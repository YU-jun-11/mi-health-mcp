"""Compact vitals & one-shot sleep brief for Aru local timesense hook."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from typing import Any

from mi_health.credentials import CredentialStore
from mi_health.db import Database
from mi_health.menstruation import build_menstruation_summary, read_cached_menstruation
from mi_health.services import QueryService

CN_TZ = timezone(timedelta(hours=8))
SEEN_SLEEP_KEY = "timesense_last_seen_sleep_id"


def _fmt_hm(iso_str: str | None) -> str:
    if not iso_str:
        return ""
    if "T" in iso_str:
        return iso_str.split("T", 1)[1][:5]
    return iso_str[11:16]


def _fmt_md_hm(iso_str: str | None) -> str:
    if not iso_str or len(iso_str) < 16:
        return ""
    return f"{iso_str[5:10]} {_fmt_hm(iso_str)}"


def _fmt_dur(mins: int | float | None) -> str:
    m = int(round(mins or 0))
    h, r = divmod(m, 60)
    return f"{h}小时{r}分" if h > 0 else f"{r}分"


def _summarize_sleep(row: dict[str, Any]) -> str:
    start_s = _fmt_md_hm(row.get("start_at"))
    end_hm = _fmt_hm(row.get("end_at"))
    asleep = row.get("time_asleep_minutes") or row.get("duration_minutes") or 0
    deep = rem = awake = 0
    for seg in row.get("stages") or []:
        st = seg.get("stage")
        mins = int(seg.get("minutes") or 0)
        if st == "deep":
            deep += mins
        elif st == "rem":
            rem += mins
        elif st == "awake":
            awake += mins
    parts = []
    if deep > 0:
        parts.append(f"深睡 {_fmt_dur(deep)}")
    if rem > 0:
        parts.append(f"REM {_fmt_dur(rem)}")
    if awake > 0:
        parts.append(f"中途醒 {awake} 分钟")
    avg_hrv = row.get("avg_hrv_ms")
    if avg_hrv:
        parts.append(f"HRV {avg_hrv}ms")
    joined = "，".join(parts)
    extra = f"（{joined}）" if parts else ""
    tag = "小睡 " if row.get("is_nap") else ""
    return f"{tag}{start_s} 睡着 → {end_hm} 醒，实际睡了 {_fmt_dur(asleep)}{extra}"


def build_vitals_brief(
    service: QueryService, db: Database, store: CredentialStore, mark_seen: bool = False
) -> dict[str, Any]:
    now_cn = datetime.now(CN_TZ)
    today = now_cn.date().isoformat()
    start_3d = (now_cn.date() - timedelta(days=3)).isoformat()

    uid = service.user_id()

    sum_rows = db.query_summary(uid, start_3d, today)
    today_sum = next((r for r in sum_rows if r.get("date") == today), None)
    if today_sum is None and sum_rows:
        today_sum = sum_rows[-1]

    steps = int(today_sum["steps"]) if today_sum and today_sum.get("steps") is not None else None
    energy = int(round(today_sum["active_kcal"])) if today_sum and today_sum.get("active_kcal") is not None else None

    hr_rows = db.query_heart_rate(uid, start_3d, today, None, 2000)
    latest_hr = hr_rows[-1] if hr_rows else None
    heart = int(latest_hr["bpm"]) if latest_hr and latest_hr.get("bpm") is not None else None
    heart_at = _fmt_hm(latest_hr.get("timestamp")) if latest_hr else None

    hr_max = None
    if hr_rows:
        recent_vals = [int(r["bpm"]) for r in hr_rows[-144:] if r.get("bpm")]
        if recent_vals:
            hr_max = max(recent_vals)

    st_rows = db.query_stress(uid, start_3d, today, 500)
    latest_st = st_rows[-1] if st_rows else None
    stress = int(latest_st["stress_score"]) if latest_st and latest_st.get("stress_score") is not None else None

    sp_rows = db.query_spo2(uid, start_3d, today, 100)
    latest_sp = sp_rows[-1] if sp_rows else None
    oxygen = int(round(latest_sp["spo2_pct"])) if latest_sp and latest_sp.get("spo2_pct") is not None else None

    sleep_rows = db.query_sleep(uid, start_3d, today, include_naps=True)
    latest_sleep = sleep_rows[-1] if sleep_rows else None
    sleep_id = latest_sleep.get("sleep_id") if latest_sleep else None
    sleep_text = _summarize_sleep(latest_sleep) if latest_sleep else None
    last_seen_id = db.get_setting(SEEN_SLEEP_KEY) or ""
    sleep_new = bool(sleep_id and sleep_id != last_seen_id)
    if mark_seen and sleep_new and sleep_id:
        db.set_setting(SEEN_SLEEP_KEY, str(sleep_id))

    m_summary = build_menstruation_summary(db, read_cached_menstruation(db))
    m_data = m_summary.get("data") or {}
    m_pred = m_data.get("prediction") or {}
    in_period = bool(m_pred.get("in_period"))
    cycle_phase = m_pred.get("phase") if m_data.get("has_data") else None
    cycle_day = m_pred.get("day_in_cycle") if m_data.get("has_data") else None
    days_until_next = m_pred.get("days_until_next") if m_data.get("has_data") else None

    hr_state = db.get_sync_state(uid, "heart_rate") or {}
    synced_iso = hr_state.get("last_synced_at")
    synced_at_ms = int(datetime.now(UTC).timestamp() * 1000)
    if synced_iso:
        try:
            synced_at_ms = int(datetime.fromisoformat(synced_iso).timestamp() * 1000)
        except Exception:
            pass

    return {
        "at": synced_at_ms,
        "steps": steps,
        "energy": energy,
        "heart": heart,
        "heart_at": heart_at,
        "heart_max": hr_max,
        "stress": stress,
        "oxygen": oxygen,
        "sleep": sleep_text,
        "sleep_id": sleep_id,
        "sleep_new": sleep_new,
        "period": 1 if in_period else 0,
        "cycle_phase": cycle_phase,
        "cycle_day": cycle_day,
        "days_until_next": days_until_next,
    }
