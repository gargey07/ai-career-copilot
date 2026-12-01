"""
Daily Pipeline Scheduler Logic
──────────────────────────────
Invoked by Vercel Schedules via /api/cron/tick (replacing the old in-process
while-True loop). Uses per-day DB locks in `api_usage` so overlapping or
repeated ticks never double-fetch or double-email any user.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone

from core.config import get_settings
from core.usage_guard import check_budget
from database.neon_client import get_db

logger = logging.getLogger(__name__)
settings = get_settings()

IST = timezone(timedelta(hours=5, minutes=30))


def _user_slot(user: dict) -> str:
    """preferred_digest_time ('07:00:00' TIME, may be null/missing) -> 'HH:MM'."""
    raw = str(user.get("preferred_digest_time") or settings.digest_time)
    return raw[:5]


async def run_scheduler_tick() -> dict:
    """
    One pass of the daily scheduler:
    1. Expire past-due admin quota overrides.
    2. When the first due user of the day appears, run fetch/embed/match once.
    3. Deliver (resumes -> PDFs -> digest email) to each due user once/day.
    4. Retry today's failed digest emails (up to 3x/user/day).
    5. Send Sunday evening weekly summary recaps (IST).
    """
    from core.pipeline_runner import (
        run_fetch_and_match_jobs_only,
        _run_delivery_for_user,
        send_admin_alert,
    )

    db = get_db()
    now_ist = datetime.now(IST)
    now_hhmm = now_ist.strftime("%H:%M")
    summary: dict = {
        "ist_time": now_hhmm,
        "fetch_ran": False,
        "deliveries": 0,
        "retries": 0,
        "weekly_summaries": 0,
    }

    # Auto-expire admin quota overrides past override_expires_at
    try:
        db.table("users").update({
            "resume_quota_override": None,
            "job_count_override": None,
            "override_expires_at": None,
        }).lt("override_expires_at", datetime.now(timezone.utc).isoformat()).execute()
    except Exception:
        pass

    try:
        users = (
            db.table("users")
            .select("id, preferred_digest_time")
            .eq("is_active", True)
            .execute()
        ).data or []
    except Exception:
        users = (
            db.table("users").select("id").eq("is_active", True).execute()
        ).data or []

    due = [u for u in users if _user_slot(u) <= now_hhmm]
    if not due:
        return summary

    if check_budget("daily_pipeline", 1):
        logger.info("⏰ Scheduler: first due slot reached — running fetch/match for all users")
        summary["fetch_ran"] = True
        try:
            stats = await run_fetch_and_match_jobs_only()
            summary["fetch_stats"] = stats
            logger.info(f"⏰ Scheduler: fetch/match done — {stats}")
        except Exception as e:
            logger.error(f"❌ Scheduler fetch/match failed: {e}", exc_info=True)
            await send_admin_alert(
                "Daily fetch/match failed",
                f"The scheduled fetch/embed/match run crashed at {now_hhmm} IST:\n\n{e!r}",
            )

    for user in due:
        if not check_budget(f"daily_delivery_{user['id']}", 1):
            continue
        logger.info(f"⏰ Scheduler: delivering to user {user['id']} (slot {_user_slot(user)})")
        try:
            await _run_delivery_for_user(user["id"])
            summary["deliveries"] += 1
        except Exception as e:
            logger.error(f"❌ Scheduled delivery failed for {user['id']}: {e}", exc_info=True)
            await send_admin_alert(
                "Digest delivery failed",
                f"Delivery for user {user['id']} (slot {_user_slot(user)}) crashed:\n\n{e!r}",
            )

    # Same-day failed digest retry (capped at 3 tries/user/day)
    try:
        logs_resp = (
            db.table("email_logs")
            .select("user_id, status, sent_at")
            .eq("type", "morning_digest")
            .gte("sent_at", date.today().isoformat())
            .order("sent_at", desc=True)
            .execute()
        )
        latest_status: dict[str, str] = {}
        for row in logs_resp.data or []:
            uid = row.get("user_id")
            if uid and uid not in latest_status:
                latest_status[uid] = row.get("status")
        retry_candidates = [uid for uid, status in latest_status.items() if status == "failed"]
    except Exception as e:
        logger.warning(f"   Couldn't check email_logs for digest retry candidates: {e}")
        retry_candidates = []

    if retry_candidates:
        from core.email_sender import send_morning_digest
        for uid in retry_candidates:
            if not check_budget(f"digest_retry_{uid}", 3):
                continue
            logger.info(f"⏰ Scheduler: retrying failed digest for user {uid}")
            try:
                if await send_morning_digest(uid):
                    summary["retries"] += 1
            except Exception as e:
                logger.error(f"❌ Digest retry crashed for {uid}: {e}", exc_info=True)

    # Weekly summary: Sunday evenings IST
    if now_ist.strftime("%a") == "Sun" and now_hhmm >= "18:00":
        from core.email_sender import send_weekly_summary
        for user in users:
            if not check_budget(f"weekly_summary_{user['id']}", 1):
                continue
            try:
                if await send_weekly_summary(user["id"]):
                    summary["weekly_summaries"] += 1
            except Exception as e:
                logger.error(f"❌ Weekly summary crashed for {user['id']}: {e}", exc_info=True)

    return summary
