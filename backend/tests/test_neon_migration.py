"""
Tests for Neon Serverless Postgres + Vercel migration:
- Pure-Python PDF rendering across all 4 templates + Unicode safety
- Signed private-file tokens
- Cron endpoint secret enforcement
- File serving endpoints for Neon stored_files
- Neon query serialization & URL normalization
"""
from __future__ import annotations
import asyncio

import pytest
from fastapi import HTTPException
from starlette.requests import Request

import api.routes.cron as cron_module
import api.routes.files as files_module
import database.neon_client as neon_client
from core.access_token import generate_file_token, verify_file_token
from core.pdf_generator import render_resume_pdf_bytes


SAMPLE_RESUME = """
SUMMARY
Product-focused engineer with 4 years building Python APIs and React web apps.

PROFESSIONAL EXPERIENCE
Senior Backend Engineer | Acme Corp | 2022 - Present
- Built FastAPI microservices handling 50k+ daily requests — reduced p95 latency by 40%.
- Migrated Postgres vector search to Neon (₹0 infra cost).

SKILLS
Tools: Python, FastAPI, PostgreSQL, Next.js
Skills: System Design, API Architecture

EDUCATION
B.Tech Computer Science | IIT Bombay | 2020
""".strip()


@pytest.mark.parametrize("style", ["professional", "modern", "classic", "minimal"])
def test_pure_python_pdf_renders_valid_pdf_for_all_styles(style):
    pdf_bytes = render_resume_pdf_bytes(
        user_name="Gargey Patel 🚀",
        user_email="gargey@dctwu.com",
        job_title="Backend Engineer",
        company="Acme",
        resume_text=SAMPLE_RESUME,
        template_name=style,
        user_location="Mumbai, India",
        linkedin_url="https://www.linkedin.com/in/gargey/",
        github_url="https://github.com/gargey",
    )
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 1000


def test_file_token_sign_and_verify():
    token = generate_file_token("abc-123.pdf", expires_in_seconds=60)
    assert verify_file_token("abc-123.pdf", token) is True
    assert verify_file_token("other.pdf", token) is False
    assert verify_file_token("abc-123.pdf", "0.bad") is False


def test_cron_requires_valid_secret(monkeypatch):
    def _req(headers: list[tuple[bytes, bytes]]) -> Request:
        return Request({"type": "http", "method": "POST", "path": "/api/cron/tick", "headers": headers})

    monkeypatch.setattr(cron_module.settings, "cron_secret", "")
    with pytest.raises(HTTPException) as e:
        asyncio.run(cron_module.cron_tick(_req([])))
    assert e.value.status_code == 403

    monkeypatch.setattr(cron_module.settings, "cron_secret", "super-secret")
    with pytest.raises(HTTPException) as e:
        asyncio.run(cron_module.cron_tick(_req([(b"authorization", b"Bearer wrong")])))
    assert e.value.status_code == 401

    async def fake_tick():
        return {"ist_time": "07:00", "fetch_ran": True, "deliveries": 1}

    monkeypatch.setattr(cron_module, "run_scheduler_tick", fake_tick)
    res = asyncio.run(cron_module.cron_tick(_req([(b"authorization", b"Bearer super-secret")])))
    assert res["status"] == "ok"
    assert res["fetch_ran"] is True


def test_file_serving_routes(monkeypatch):
    monkeypatch.setattr(
        files_module,
        "get_stored_file",
        lambda bucket, path: (b"%PDF-1.4 sample", "application/pdf") if path == "u1/test.pdf" else None,
    )

    resp = asyncio.run(files_module.serve_public_resume("u1/test.pdf"))
    assert resp.status_code == 200
    assert resp.body == b"%PDF-1.4 sample"

    with pytest.raises(HTTPException) as e404:
        asyncio.run(files_module.serve_public_resume("u1/missing.pdf"))
    assert e404.value.status_code == 404

    token = generate_file_token("u1/test.pdf", 60)
    priv = asyncio.run(files_module.serve_private_upload("u1/test.pdf", token=token))
    assert priv.status_code == 200

    with pytest.raises(HTTPException) as e403:
        asyncio.run(files_module.serve_private_upload("u1/test.pdf", token="bad.token"))
    assert e403.value.status_code == 403


def test_neon_database_url_normalization(monkeypatch):
    monkeypatch.setattr(
        neon_client.get_settings(),
        "database_url",
        "postgresql+asyncpg://u:p@ep-cool.us-east-1.aws.neon.tech/neondb",
    )
    url = neon_client.get_database_url()
    assert url.startswith("postgresql://")
    assert "sslmode=require" in url
