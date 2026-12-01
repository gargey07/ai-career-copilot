"""
Vercel Schedules / Cron Endpoint
────────────────────────────────
Triggered periodically by Vercel Schedules (`vercel.json` -> `schedules`).
Fails closed unless `CRON_SECRET` is configured and matched via either
`Authorization: Bearer <secret>` or `X-Cron-Secret: <secret>`.
"""
from __future__ import annotations
import hmac
import logging

from fastapi import APIRouter, HTTPException, Request

from core.config import get_settings
from core.scheduler import run_scheduler_tick

logger = logging.getLogger(__name__)
settings = get_settings()
router = APIRouter()


def _verify_cron_secret(request: Request) -> None:
    expected = (settings.cron_secret or "").strip()
    if not expected:
        raise HTTPException(403, "Cron endpoint is disabled (CRON_SECRET not set).")

    auth = (request.headers.get("authorization") or "").strip()
    bearer = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    header_secret = (request.headers.get("x-cron-secret") or "").strip()
    candidate = bearer or header_secret

    if not candidate or not hmac.compare_digest(candidate, expected):
        raise HTTPException(401, "Invalid cron secret.")


@router.post("/tick")
@router.get("/tick")
async def cron_tick(request: Request):
    _verify_cron_secret(request)
    result = await run_scheduler_tick()
    return {"status": "ok", **result}
