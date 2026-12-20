"""Admin session, API-key management, and Xiaomi login."""

from __future__ import annotations

import hashlib
import json
import secrets
import time
import uuid
from typing import Any

import httpx
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from mi_health.api.auth import generate_key, normalize_scopes
from mi_health.db import Database
from mi_health.security import (
    check_outbound_request,
    safe_error,
    validate_region,
    validate_xiaomi_url,
)

router = APIRouter()
LOGIN_URL_ENDPOINT = "https://account.xiaomi.com/longPolling/loginUrl"
LOGIN_PREFIX = "&&&START&&&"
_hasher = PasswordHasher()


class LoginRequest(BaseModel):
    password: str


class CreateKeyRequest(BaseModel):
    label: str | None = None
    scopes: list[str] | str = "read"


class XiaomiPasswordLoginRequest(BaseModel):
    account: str
    password: str
    region: str = "cn"


class XiaomiManualCredsRequest(BaseModel):
    user_id: str
    pass_token: str
    region: str = "cn"


def _store(request: Request):
    return request.app.state.store


def _db(request: Request) -> Database:
    return request.app.state.db


def _verify_admin(request: Request) -> dict[str, Any]:
    session = request.session
    if not session.get("admin"):
        raise HTTPException(status_code=401, detail="admin login required")
    return session


def _require_csrf(request: Request, session: dict[str, Any]) -> None:
    token = request.headers.get("x-csrf-token", "")
    if not token or not secrets.compare_digest(token, str(session.get("csrf", ""))):
        raise HTTPException(status_code=403, detail="invalid CSRF token")


def _check_password(settings, password: str) -> None:
    if not settings.admin_password_hash:
        raise HTTPException(status_code=503, detail="admin password is not configured")
    try:
        _hasher.verify(settings.admin_password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError) as exc:
        raise HTTPException(status_code=401, detail="invalid password") from exc


@router.post("/api/auth/login")
async def login(body: LoginRequest, request: Request) -> dict[str, Any]:
    _check_password(request.app.state.settings, body.password)
    request.session.clear()
    request.session["admin"] = True
    request.session["csrf"] = secrets.token_urlsafe(24)
    return {
        "status": "ok",
        "data": {"authenticated": True, "csrf_token": request.session["csrf"]},
    }


@router.post("/api/auth/logout")
async def logout(request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    request.session.clear()
    return {"status": "ok", "data": {"authenticated": False}}


@router.get("/api/auth/me")
async def me(request: Request) -> dict[str, Any]:
    session = request.session
    authenticated = bool(session.get("admin"))
    return {
        "status": "ok",
        "data": {
            "authenticated": authenticated,
            "csrf_token": session.get("csrf") if authenticated else None,
        },
    }


@router.get("/api/keys")
async def list_keys(request: Request) -> dict[str, Any]:
    _verify_admin(request)
    data = _db(request).list_api_keys()
    return {"status": "ok", "data": data, "meta": {"count": len(data)}}


@router.post("/api/keys", status_code=201)
async def create_key(body: CreateKeyRequest, request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    scopes = normalize_scopes(body.scopes)
    token, hashed, prefix = generate_key()
    _db(request).create_api_key(hashed, prefix, body.label, ",".join(sorted(scopes)))
    return {
        "status": "ok",
        "data": {
            "token": token,
            "prefix": prefix,
            "label": body.label,
            "scopes": sorted(scopes),
        },
        "meta": {"note": "store this token now; it is shown only once"},
    }


@router.delete("/api/keys/{prefix}")
async def revoke_key(prefix: str, request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    if not _db(request).revoke_api_key(prefix):
        raise HTTPException(status_code=404, detail="key prefix not found")
    return {"status": "ok", "data": {"prefix": prefix, "revoked": True}}


def _parse_login_payload(text: str) -> dict[str, Any]:
    if text.startswith(LOGIN_PREFIX):
        text = text[len(LOGIN_PREFIX) :]
    return json.loads(text)


@router.post("/api/auth/qr/start")
async def qr_start(request: Request, region: str = "cn") -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    try:
        validate_region(region)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Unsupported Xiaomi region") from exc
    params = {
        "_qrsize": "480",
        "qs": "%3Fsid%3Dxiaomiio%26_json%3Dtrue",
        "callback": "https://sts.api.io.mi.com/sts",
        "_hasLogo": "false",
        "sid": "xiaomiio",
        "serviceParam": "",
        "_locale": "zh_CN",
        "_dc": str(int(time.time() * 1000)),
    }
    try:
        async with httpx.AsyncClient(follow_redirects=False, timeout=20, trust_env=False, event_hooks={"request": [check_outbound_request]}) as client:
            resp = await client.get(LOGIN_URL_ENDPOINT, params=params)
            resp.raise_for_status()
            data = _parse_login_payload(resp.text)
    except (httpx.HTTPError, json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Xiaomi login service failed: {safe_error(exc)}") from exc
    if not data.get("lp") or not data.get("loginUrl"):
        raise HTTPException(status_code=502, detail="Xiaomi did not return a login URL")
    try:
        validate_xiaomi_url(data["lp"])
        validate_xiaomi_url(data["loginUrl"])
    except (ValueError, httpx.InvalidURL) as exc:
        raise HTTPException(status_code=502, detail="Xiaomi returned an untrusted login URL") from exc
    token = uuid.uuid4().hex
    request.app.state.qr_sessions[token] = {
        "lp": data["lp"],
        "login_url": data["loginUrl"],
        "region": region or "cn",
        "created_at": time.time(),
        "expires_in": int(data.get("timeout", 300)),
        "status": "waiting",
    }
    return {
        "status": "ok",
        "data": {
            "qr_token": token,
            "login_url": data["loginUrl"],
            "expires_in": int(data.get("timeout", 300)),
        },
        "meta": {"instruction": "scan the login_url QR with the Xiaomi app"},
    }


@router.get("/api/auth/qr/poll")
async def qr_poll(token: str, request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    sessions = request.app.state.qr_sessions
    sess = sessions.get(token)
    if sess is None:
        raise HTTPException(status_code=404, detail="unknown qr token")
    if sess["status"] == "confirmed":
        return {"status": "ok", "data": {"status": "confirmed", "user_id": sess.get("user_id")}}
    if time.time() - sess["created_at"] > sess["expires_in"] + 10:
        sess["status"] = "expired"
        return {"status": "ok", "data": {"status": "expired"}}
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False, trust_env=False, event_hooks={"request": [check_outbound_request]}) as client:
            resp = await client.get(sess["lp"])
    except (httpx.HTTPError, ValueError):
        return {"status": "ok", "data": {"status": "waiting"}}
    if resp.status_code != 200:
        return {"status": "ok", "data": {"status": "waiting"}}
    try:
        body = _parse_login_payload(resp.text)
    except (json.JSONDecodeError, ValueError):
        return {"status": "ok", "data": {"status": "waiting"}}
    if body.get("code") != 0 or not body.get("userId") or not body.get("passToken"):
        return {"status": "ok", "data": {"status": "waiting"}}
    user_id = str(body["userId"])
    _store(request).set(user_id, str(body["passToken"]), sess["region"])
    sess["status"] = "confirmed"
    sess["user_id"] = user_id
    return {"status": "ok", "data": {"status": "confirmed", "user_id": user_id}}


@router.post("/api/auth/xiaomi/login")
async def xiaomi_password_login(body: XiaomiPasswordLoginRequest, request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    try:
        validate_region(body.region)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Unsupported Xiaomi region") from exc
    account = body.account.strip()
    password = body.password
    if not account or not password:
        raise HTTPException(status_code=400, detail="请填写小米账号和密码")
    device_id = "wb_" + uuid.uuid4().hex[:16]
    headers = {
        "User-Agent": "APP/com.xiaomi.mihome APPV/6.0.103 iosPassportSDK/3.9.0 iOS/14.4 miHSTS",
        "Cookie": f"sdkVersion=3.9; deviceId={device_id}",
    }
    try:
        async with httpx.AsyncClient(follow_redirects=False, timeout=20, trust_env=False, headers=headers) as client:
            r1 = await client.get(
                "https://account.xiaomi.com/pass/serviceLogin",
                params={"sid": "miothealth", "_json": "true"},
            )
            r1.raise_for_status()
            d1 = _parse_login_payload(r1.text)
            pw_hash = hashlib.md5(password.encode("utf-8")).hexdigest().upper()
            form = {
                "_json": "true",
                "qs": d1.get("qs", "%3Fsid%3Dmiothealth%26_json%3Dtrue"),
                "sid": d1.get("sid", "miothealth"),
                "_sign": d1.get("_sign", ""),
                "callback": d1.get("callback", "https://sts-hlth.io.mi.com/healthapp/sts"),
                "user": account,
                "hash": pw_hash,
                "serviceParam": d1.get("serviceParam", ""),
            }
            r2 = await client.post(
                "https://account.xiaomi.com/pass/serviceLoginAuth2",
                data=form,
            )
            r2.raise_for_status()
            d2 = _parse_login_payload(r2.text)
    except (httpx.HTTPError, json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"小米登录接口异常：{safe_error(exc)}") from exc

    if d2.get("userId") and d2.get("passToken"):
        user_id = str(d2["userId"])
        _store(request).set(user_id, str(d2["passToken"]), body.region or "cn")
        return {
            "status": "ok",
            "data": {"status": "confirmed", "user_id": user_id},
        }

    if d2.get("notificationUrl"):
        return {
            "status": "ok",
            "data": {
                "status": "verify_required",
                "notification_url": d2["notificationUrl"],
                "message": "小米触发了安全验证，点下方链接完成验证后再点一次登录即可；或切到「一键跳转登录」。",
            },
        }

    code_val = d2.get("code")
    desc = d2.get("desc") or d2.get("description") or f"code={code_val}"
    raise HTTPException(status_code=400, detail=f"小米登录未通过：{desc}")


@router.post("/api/auth/xiaomi/credentials")
async def xiaomi_manual_creds(body: XiaomiManualCredsRequest, request: Request) -> dict[str, Any]:
    session = _verify_admin(request)
    _require_csrf(request, session)
    try:
        validate_region(body.region)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Unsupported Xiaomi region") from exc
    uid = body.user_id.strip()
    pt = body.pass_token.strip()
    if not uid or not pt:
        raise HTTPException(status_code=400, detail="请填写 userId 和 passToken")
    _store(request).set(uid, pt, body.region or "cn")
    return {"status": "ok", "data": {"status": "confirmed", "user_id": uid}}
