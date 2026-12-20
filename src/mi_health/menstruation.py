"""Menstruation cycle fetcher, cache, and predictor for Xiaomi Mi Fitness."""

from __future__ import annotations

import json
import logging
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Any

from mi_health.credentials import CredentialStore
from mi_health.db import Database
from mi_health.xiaomi.client import MiFitnessCloudAdapter

logger = logging.getLogger(__name__)
CACHE_KEY = "menstruation_cache_v1"
CFG_KEY = "menstruation_config_v1"
CN_TZ = timezone(timedelta(hours=8))


def _load_cfg(db: Database) -> dict[str, int]:
    raw = db.get_setting(CFG_KEY)
    if raw:
        try:
            d = json.loads(raw)
            return {
                "cycle_days": max(20, min(45, int(d.get("cycle_days", 28)))),
                "period_days": max(2, min(10, int(d.get("period_days", 5)))),
            }
        except Exception:
            pass
    return {"cycle_days": 28, "period_days": 5}


def save_cycle_config(db: Database, cycle_days: int, period_days: int) -> dict[str, int]:
    cfg = {
        "cycle_days": max(20, min(45, int(cycle_days))),
        "period_days": max(2, min(10, int(period_days))),
    }
    db.set_setting(CFG_KEY, json.dumps(cfg))
    return cfg


def _parse_cycles(raw_records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    events: list[tuple[date, int]] = []
    for r in raw_records:
        try:
            val = r.get("value")
            if isinstance(val, str):
                val = json.loads(val)
            ts = int(val.get("date_time") or r.get("time"))
            status = int(val.get("status", 0))
            d = datetime.fromtimestamp(ts, CN_TZ).date()
            if status in (1, 2):
                events.append((d, status))
        except Exception:
            continue
    events.sort(key=lambda x: (x[0], x[1]))

    cycles: list[dict[str, Any]] = []
    cur_start: date | None = None
    for d, status in events:
        if status == 1:
            if cur_start is not None:
                cycles.append({"start_date": cur_start.isoformat(), "end_date": None, "duration_days": None})
            cur_start = d
        elif status == 2:
            if cur_start is not None and d >= cur_start:
                dur = (d - cur_start).days + 1
                cycles.append({
                    "start_date": cur_start.isoformat(),
                    "end_date": d.isoformat(),
                    "duration_days": dur,
                })
                cur_start = None
    if cur_start is not None:
        cycles.append({"start_date": cur_start.isoformat(), "end_date": None, "duration_days": None})
    return cycles


def build_menstruation_summary(db: Database, cached: dict[str, Any] | None) -> dict[str, Any]:
    cfg = _load_cfg(db)
    cycles = (cached or {}).get("cycles", [])
    synced_at = (cached or {}).get("synced_at")

    cycle_days = cfg["cycle_days"]
    period_days = cfg["period_days"]
    if len(cycles) >= 2:
        gaps = []
        for i in range(1, len(cycles)):
            d1 = date.fromisoformat(cycles[i - 1]["start_date"])
            d2 = date.fromisoformat(cycles[i]["start_date"])
            gap = (d2 - d1).days
            if 18 <= gap <= 50:
                gaps.append(gap)
        if gaps:
            cycle_days = round(sum(gaps) / len(gaps))

    durs = [c["duration_days"] for c in cycles if isinstance(c.get("duration_days"), int) and 2 <= c["duration_days"] <= 10]
    if durs:
        period_days = round(sum(durs) / len(durs))

    today = datetime.now(CN_TZ).date()
    latest = cycles[-1] if cycles else None

    if not latest:
        return {
            "status": "ok",
            "data": {
                "has_data": False,
                "cycle_days": cycle_days,
                "period_days": period_days,
                "cycles": [],
                "latest": None,
                "prediction": None,
            },
            "meta": {"last_synced_at": synced_at, "source": "mi_fitness_cloud"},
        }

    last_start = date.fromisoformat(latest["start_date"])
    last_end = date.fromisoformat(latest["end_date"]) if latest.get("end_date") else None
    day_in_cycle = (today - last_start).days + 1
    next_start = last_start + timedelta(days=cycle_days)
    while next_start < today and last_end is not None:
        if (today - next_start).days <= 14:
            break
        next_start += timedelta(days=cycle_days)

    days_until_next = (next_start - today).days
    ovulation_date = next_start - timedelta(days=14)
    fertile_start = ovulation_date - timedelta(days=5)
    fertile_end = ovulation_date + timedelta(days=1)

    in_period = False
    if last_end is None and 1 <= day_in_cycle <= max(period_days + 2, 7):
        in_period = True
    elif last_end is not None and last_start <= today <= last_end:
        in_period = True

    if in_period:
        phase = "经期中"
        phase_en = "Menstrual"
        tip = "注意保暖、多喝温水，少碰生冷辛辣"
    elif fertile_start <= today <= fertile_end:
        phase = "排卵期"
        phase_en = "Ovulation"
        tip = "精力较佳，记得按时吃饭多补水"
    elif today < fertile_start:
        phase = "卵泡期"
        phase_en = "Follicular"
        tip = "状态逐步回升，适合舒展和轻运动"
    else:
        phase = "黄体期"
        phase_en = "Luteal"
        tip = "临近经期容易乏力或情绪敏感，早点歇着"

    progress = min(100, max(4, round((max(1, day_in_cycle) / cycle_days) * 100)))

    return {
        "status": "ok",
        "data": {
            "has_data": True,
            "today": today.isoformat(),
            "cycle_days": cycle_days,
            "period_days": period_days,
            "cycles": cycles,
            "latest": latest,
            "prediction": {
                "day_in_cycle": day_in_cycle,
                "in_period": in_period,
                "phase": phase,
                "phase_en": phase_en,
                "tip": tip,
                "next_start_date": next_start.isoformat(),
                "days_until_next": days_until_next,
                "ovulation_date": ovulation_date.isoformat(),
                "fertile_window": [fertile_start.isoformat(), fertile_end.isoformat()],
                "progress_pct": progress,
            },
        },
        "meta": {"last_synced_at": synced_at, "source": "mi_fitness_cloud"},
    }


def read_cached_menstruation(db: Database) -> dict[str, Any] | None:
    raw = db.get_setting(CACHE_KEY)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


async def sync_menstruation(db: Database, store: CredentialStore) -> dict[str, Any]:
    creds = store.require()
    today = datetime.now(CN_TZ).date()
    start = (today - timedelta(days=365)).isoformat()
    end = (today + timedelta(days=1)).isoformat()
    adapter = MiFitnessCloudAdapter(creds.user_id, creds.pass_token, creds.region)
    await adapter.connect()
    try:
        raw_records = await adapter._fetch_key("menstruation", start, end)
    finally:
        await adapter.close()
    cycles = _parse_cycles(raw_records)
    cached = {
        "cycles": cycles,
        "raw_count": len(raw_records),
        "synced_at": datetime.now(UTC).isoformat(),
    }
    db.set_setting(CACHE_KEY, json.dumps(cached, ensure_ascii=False))
    return build_menstruation_summary(db, cached)


async def get_menstruation(db: Database, store: CredentialStore, force_refresh: bool = False) -> dict[str, Any]:
    cached = read_cached_menstruation(db)
    need_sync = force_refresh or cached is None
    if not need_sync and cached and cached.get("synced_at"):
        try:
            age = (datetime.now(UTC) - datetime.fromisoformat(cached["synced_at"])).total_seconds()
            if age > 6 * 3600:
                need_sync = True
        except Exception:
            need_sync = True
    if need_sync:
        try:
            return await sync_menstruation(db, store)
        except Exception as exc:
            logger.warning("menstruation sync failed: %s", exc)
            if cached is not None:
                return build_menstruation_summary(db, cached)
            raise
    return build_menstruation_summary(db, cached)
