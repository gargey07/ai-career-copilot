"""
File Serving API — Neon `stored_files` Storage
────────────────────────────────────────────
Replaces Supabase Storage public/signed URLs:
- GET /api/files/resumes/{path}         → public generated resume PDFs
- GET /api/files/resume-uploads/{path}  → private uploaded resumes (requires short-lived signed token)
"""
from __future__ import annotations
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from core.access_token import verify_file_token
from database.neon_client import get_stored_file

router = APIRouter()


@router.get("/resumes/{file_path:path}")
async def serve_public_resume(file_path: str):
    clean_path = file_path.lstrip("/")
    if not clean_path or ".." in clean_path:
        raise HTTPException(400, "Invalid file path.")
    found = get_stored_file("resumes", clean_path)
    if not found:
        raise HTTPException(404, "Resume file not found.")
    data, content_type = found
    filename = Path(clean_path).name or "resume.pdf"
    return Response(
        content=data,
        media_type=content_type or "application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{filename}"',
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/resume-uploads/{file_path:path}")
async def serve_private_upload(file_path: str, token: str = Query(..., description="Signed file token")):
    clean_path = file_path.lstrip("/")
    if not clean_path or ".." in clean_path:
        raise HTTPException(400, "Invalid file path.")
    if not verify_file_token(clean_path, token):
        raise HTTPException(403, "Invalid or expired file token.")
    found = get_stored_file("resume-uploads", clean_path)
    if not found:
        raise HTTPException(404, "Uploaded resume not found.")
    data, content_type = found
    filename = Path(clean_path).name or "resume"
    return Response(
        content=data,
        media_type=content_type or "application/octet-stream",
        headers={
            "Content-Disposition": f'inline; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
