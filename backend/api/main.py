"""
AI Career Copilot — FastAPI Application Entry Point
"""
import logging
import os
import sys
from contextlib import asynccontextmanager

# Ensure backend/ root is on sys.path regardless of how ASGI/Vercel invokes api.main
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from core.config import get_settings
from database.neon_client import get_db
from api.routes import (
    resumes,
    suggestions,
    users,
    admin,
    unsubscribe,
    redirect,
    analytics,
    auth,
    files,
    cron,
)

# ── Logger Setup ─────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger(__name__)

settings = get_settings()


# ── App Lifespan ─────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Runs on startup and shutdown (serverless-safe — no background loops)."""
    logger.info(f"🚀 AI Career Copilot API starting — env: {settings.app_env}")
    yield
    logger.info("👋 AI Career Copilot API shutting down")


# ── FastAPI App ───────────────────────────────────────────────────────────────
app = FastAPI(
    title="AI Career Copilot API",
    description="Backend API for AI-powered job discovery, matching, and resume generation.",
    version="2.1.0",
    lifespan=lifespan,
)

# ── CORS ─────────────────────────────────────────────────────────────────────
VERCEL_TEAM_ORIGIN_REGEX = r"^https://(.*gargeypatel123-2282s-projects\.vercel\.app|.*gargeypatel123\.workers\.dev)$"
KNOWN_PRODUCTION_ORIGINS = {
    "https://ai-career-copilot-taupe-five.vercel.app",
    "https://ai-career-copilot.gargeypatel123.workers.dev",
}

extra_origins = [
    o for o in [
        settings.frontend_url,
        settings.resolved_frontend_url,
        f"https://{os.getenv('VERCEL_URL')}" if os.getenv("VERCEL_URL") else "",
    ]
    if o
]
allowed_origins = (
    ["*"]
    if settings.is_development
    else list(KNOWN_PRODUCTION_ORIGINS | set(extra_origins))
)
allow_origin_regex = None if settings.is_development else VERCEL_TEAM_ORIGIN_REGEX


class CatchExceptionsMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        try:
            return await call_next(request)
        except Exception as exc:
            logger.error(f"Unhandled exception on {request.method} {request.url.path}: {exc}", exc_info=True)
            return JSONResponse(status_code=500, content={"detail": f"Internal server error: {exc}"})


app.add_middleware(CatchExceptionsMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=allow_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Routes ───────────────────────────────────────────────────────────────────
@app.get("/", tags=["Health"])
async def root():
    return {
        "status": "ok",
        "service": "AI Career Copilot API",
        "version": "2.1.0",
        "env": settings.app_env,
    }


@app.get("/health", tags=["Health"])
async def health():
    """Wakes Neon Postgres and confirms DB connectivity."""
    try:
        get_db().ping()
        return {"status": "healthy", "database": "neon"}
    except Exception as exc:
        logger.error(f"Healthcheck DB ping failed: {exc}")
        return JSONResponse(
            status_code=503,
            content={"status": "unhealthy", "database": "unreachable"},
        )


app.include_router(resumes.router,     prefix="/api/resumes",     tags=["Resumes"])
app.include_router(suggestions.router, prefix="/api/suggestions", tags=["Suggestions"])
app.include_router(users.router,       prefix="/api/users",       tags=["Users"])
app.include_router(admin.router,       prefix="/api/admin",       tags=["Admin"])
app.include_router(analytics.router,   prefix="/api/analytics",   tags=["Analytics"])
app.include_router(auth.router,        prefix="/api/auth",        tags=["Auth"])
app.include_router(files.router,       prefix="/api/files",       tags=["Files"])
app.include_router(cron.router,        prefix="/api/cron",        tags=["Cron"])
app.include_router(unsubscribe.router, tags=["Unsubscribe"])
app.include_router(redirect.router,    tags=["Redirect"])
