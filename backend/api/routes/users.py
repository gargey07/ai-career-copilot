"""
Users API — profile + dashboard reads
──────────────────────────────────────
The frontend can't read users/user_jobs directly: those tables have RLS
(auth.uid() = id) and the app has no Supabase auth session, so anon reads
are always blocked. These reads go through the backend's service_role
client (which bypasses RLS) instead — same pattern as /resumes/confirm.

Every user-scoped endpoint here requires a signed dashboard token
(core/access_token.py) in the `t` query param — a raw user_id in the URL
is no longer enough to read a dashboard or write feedback/preferences.
"""
from __future__ import annotations
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel

from core.access_token import generate_dashboard_token, verify_dashboard_token
from core.config import get_settings
from core.usage_guard import check_budget
from database.neon_client import get_db

logger = logging.getLogger(__name__)
settings = get_settings()
router = APIRouter()

# TICKET-008: resume feedback. 'up' needs no reason; 'down' gets an
# optional reason chip — never a required field, never blocks the click.
ALLOWED_FEEDBACK = {"up", "down"}
ALLOWED_REASONS = {
    "", "too_generic", "missing_skills", "wrong_project_highlighted",
    "experience_not_prioritized", "formatting_issue", "other",
}

# Job-relevance feedback — a different signal from the resume thumbs above:
# "this JOB isn't for me" (feeds matching penalties in core/matcher.py),
# not "this resume needs work".
ALLOWED_JOB_REASONS = {
    "", "wrong_role", "too_senior", "too_junior", "wrong_location", "company",
}


def _require_dashboard_token(user_id: str, t: str, request: Request | None = None) -> None:
    """401 unless either `t` or the `auth_token` cookie is a valid dashboard token FOR this exact user."""
    candidates = [t, request.cookies.get("auth_token") if request else None]
    for candidate in candidates:
        if candidate and verify_dashboard_token(candidate) == user_id:
            return
    raise HTTPException(
        401,
        "This link is invalid or has expired — request a fresh dashboard link below.",
    )


class FeedbackRequest(BaseModel):
    feedback: str
    reason: str = ""


class JobFeedbackRequest(BaseModel):
    reason: str = ""


class AppliedRequest(BaseModel):
    applied: bool = True


class DashboardLinkRequest(BaseModel):
    email: str


class PreferencesUpdate(BaseModel):
    # Both optional so the endpoint can update either independently.
    preferred_digest_time: str | None = None
    hide_unknown_experience: bool | None = None


def compute_profile_strength(user: dict) -> int:
    """
    Profile Strength percentage — mirrors frontend/lib/profileStrength.ts
    (keep the weights in sync). Progress metric, never a gate.
    """
    def has(value) -> bool:
        return bool(str(value or "").strip())

    checks = [
        (20, bool(user.get("resume_file_path"))),
        (10, has(user.get("summary"))),
        (10, bool(user.get("work_experience") or [])),
        (10, bool(user.get("projects") or [])),
        (5, bool(user.get("education") or [])),
        (10, len(user.get("skills") or []) >= 3),
        (10, bool(user.get("target_roles") or [])),
        (5, bool(user.get("tools") or [])),
        (5, bool(user.get("preferred_locations") or [])),
        (5, has(user.get("phone")) and has(user.get("location"))),
        (5, has(user.get("linkedin_url"))),
        (5, has(user.get("portfolio_url")) or has(user.get("github_url"))),
    ]
    return sum(weight for weight, done in checks if done)


@router.get("/{user_id}/dashboard")
async def get_dashboard(user_id: str, request: Request = None, t: str = Query("", description="Signed dashboard token")):
    """Return a user's profile summary + their matched jobs for the dashboard."""
    _require_dashboard_token(user_id, t, request)
    db = get_db()

    base_fields = (
        "id, name, email, target_roles, summary, work_experience, education, "
        "skills, tools, preferred_locations, phone, location, resume_file_path, "
        "linkedin_url, portfolio_url, github_url"
    )
    # `projects` and `preferred_digest_time` are newer columns — dashboards
    # must keep working on a database that hasn't run the corresponding
    # migration yet. Try progressively smaller selects rather than 500ing
    # outright the moment either column is missing.
    user_resp = None
    for fields in (
        f"{base_fields}, projects, preferred_digest_time, hide_unknown_experience",
        f"{base_fields}, projects, preferred_digest_time",
        f"{base_fields}, projects",
        base_fields,
    ):
        try:
            user_resp = db.table("users").select(fields).eq("id", user_id).execute()
            break
        except Exception:
            continue
    if user_resp is None:
        raise HTTPException(500, "We couldn't load this profile — please try again.")
    if not user_resp.data:
        raise HTTPException(404, "We couldn't find a profile for this link.")

    full_user = user_resp.data[0]

    # feedback/job_feedback are newer columns — same missing-migration
    # fallback pattern as the `projects` select above. optimized_resume_text
    # is fetched only to derive has_optimized_resume below — the raw text
    # itself is never shipped to the dashboard (see the transform below).
    _row_fields = "id, match_score, pdf_url, digest_date, status, applied_at, optimized_resume_text, cover_letter_text, "
    _jobs_base = "id, title, company, location, is_remote, source, source_url, salary_min, salary_max, currency"
    # required_experience_months/seniority_level are migration-added jobs
    # columns — same degrade-gracefully rule as the user_jobs extras: a
    # database that hasn't run that migration must still get a dashboard.
    jobs_field_variants = (
        f"{_row_fields}jobs({_jobs_base}, required_experience_months, seniority_level)",
        f"{_row_fields}jobs({_jobs_base})",
    )
    jobs_resp = None
    for jobs_fields in jobs_field_variants:
        for extra in (", feedback, feedback_reason, job_feedback, job_feedback_reason, application_status, match_breakdown, recruiter_eval, saved_at, user_notes",
                      ", feedback, feedback_reason, job_feedback, job_feedback_reason, application_status, match_breakdown, recruiter_eval",
                      ", feedback, feedback_reason, job_feedback, job_feedback_reason, application_status, match_breakdown",
                      ", feedback, feedback_reason, job_feedback, job_feedback_reason",
                      ", feedback, feedback_reason",
                      ""):
            try:
                jobs_resp = (
                    db.table("user_jobs")
                    .select(f"{jobs_fields}{extra}")
                    .eq("user_id", user_id)
                    .order("match_score", desc=True)
                    .execute()
                )
                break
            except Exception:
                continue
        if jobs_resp is not None:
            break
    if jobs_resp is None:
        raise HTTPException(500, "We couldn't load your matches — please try again.")

    # has_optimized_resume tells the dashboard whether a resume was ever
    # queued for this match at all — without it, "no pdf_url yet" is
    # ambiguous between "not selected for AI tailoring" (normal — only the
    # top few matches get one) and "generation failed" (the bug this fixes).
    # Sending the boolean, not the resume text itself, keeps the payload
    # small and doesn't leak resume content into a page that shows job
    # postings to whoever holds the dashboard link.
    jobs = []
    for row in (jobs_resp.data or []):
        row = dict(row)
        row["has_optimized_resume"] = bool(row.pop("optimized_resume_text", None))
        # Same boolean-not-content rule as the resume text above.
        row["has_cover_letter"] = bool(row.pop("cover_letter_text", None))
        jobs.append(row)

    # Only ship the fields the dashboard needs — the rest stays server-side.
    user = {
        "id": full_user["id"],
        "name": full_user.get("name"),
        "email": full_user.get("email"),
        "target_roles": full_user.get("target_roles") or [],
        "profile_strength": compute_profile_strength(full_user),
        "preferred_digest_time": full_user.get("preferred_digest_time"),
        "hide_unknown_experience": bool(full_user.get("hide_unknown_experience")),
    }
    return {"user": user, "jobs": jobs}


@router.get("/{user_id}/profile")
async def get_profile(user_id: str, request: Request = None, t: str = Query("", description="Signed dashboard token")):
    """
    Full editable profile for the /profile edit screen — the Profile
    Strength "Improve" CTA used to dump users back into the signup flow
    with a blank form. Same token gate as the dashboard; saving goes back
    through the existing /resumes/confirm upsert.
    """
    _require_dashboard_token(user_id, t, request)
    db = get_db()

    base_fields = (
        "id, name, email, phone, location, summary, work_experience, education, "
        "target_roles, skills, tools, job_category, experience_level, "
        "preferred_locations, work_type, linkedin_url, portfolio_url, github_url, "
        "resume_file_path, confidence_flags"
    )
    user_resp = None
    for fields in (
        f"{base_fields}, projects, resume_template, secondary_categories",
        f"{base_fields}, projects, resume_template",
        f"{base_fields}, projects",
        base_fields,
    ):
        try:
            user_resp = db.table("users").select(fields).eq("id", user_id).execute()
            break
        except Exception:
            continue
    if user_resp is None:
        raise HTTPException(500, "We couldn't load this profile — please try again.")
    if not user_resp.data:
        raise HTTPException(404, "We couldn't find a profile for this link.")

    u = user_resp.data[0]
    # Shape mirrors frontend/lib/profile.ts Profile — the editor consumes it as-is.
    return {
        "basic_info": {
            "full_name": u.get("name") or "",
            "email": u.get("email") or "",
            "phone": u.get("phone") or "",
            "location": u.get("location") or "",
        },
        "summary": u.get("summary") or "",
        "work_experience": u.get("work_experience") or [],
        "projects": u.get("projects") or [],
        "education": u.get("education") or [],
        "target_roles": u.get("target_roles") or [],
        "skills": u.get("skills") or [],
        "tools": u.get("tools") or [],
        "links": {
            "linkedin": u.get("linkedin_url") or "",
            "portfolio": u.get("portfolio_url") or "",
            "github": u.get("github_url") or "",
        },
        "confidence_flags": u.get("confidence_flags") or {},
        "job_category": u.get("job_category") or "",
        "secondary_categories": u.get("secondary_categories") or [],
        "experience_level": u.get("experience_level") or "mid",
        "preferred_locations": u.get("preferred_locations") or [],
        "work_type": u.get("work_type") or [],
        "resume_template": u.get("resume_template") or "modern",
        "resume_file_path": u.get("resume_file_path"),
    }


@router.post("/request-dashboard-link")
async def request_dashboard_link(payload: DashboardLinkRequest, request: Request):
    """
    "Get my dashboard link" — for returning users whose link was lost or
    invalidated. Always answers with the same generic success whether or
    not the email exists (no account enumeration); if it does exist, the
    signed link is emailed. Rate-limited per client IP.
    """
    client_ip = (request.client.host if request.client else "unknown") or "unknown"
    if not check_budget(f"dash_link_ip_{client_ip}", 5):
        raise HTTPException(429, "Too many link requests today — please try again tomorrow.")

    email = (payload.email or "").strip().lower()
    generic = {"status": "ok", "message": "If that email has an account, your dashboard link is on its way."}
    if not email or "@" not in email:
        return generic

    db = get_db()
    try:
        resp = db.table("users").select("id, name").eq("email", email).limit(1).execute()
    except Exception as e:
        logger.warning(f"   Dashboard-link lookup failed ({e})")
        return generic
    if not resp.data:
        return generic

    user = resp.data[0]
    token = generate_dashboard_token(user["id"])
    frontend = settings.resolved_frontend_url
    link = f"{frontend}/dashboard?t={token}"
    first_name = (user.get("name") or "there").split()[0]
    html = (
        f"<p>Hi {first_name},</p>"
        f"<p>Here's your personal dashboard link:</p>"
        f"<p><a href=\"{link}\">Open my dashboard</a></p>"
        f"<p style='color:#64748B;font-size:13px'>Keep this link private — anyone who has it can see your job matches.</p>"
    )
    try:
        from core.email_sender import _send_email
        await _send_email(email, "Your AI Career Copilot dashboard link", html, unsubscribe_url="")
    except Exception as e:
        logger.error(f"   Couldn't email dashboard link to {email}: {e}")
    return generic


@router.patch("/{user_id}/preferences")
async def update_preferences(user_id: str, payload: PreferencesUpdate, request: Request = None, t: str = Query("")):
    """Update user preferences: digest time (T-012) and/or the
    hide-unknown-experience toggle. Only the fields the client sent are
    written, so each control updates independently."""
    _require_dashboard_token(user_id, t, request)
    db = get_db()

    update: dict = {}
    if payload.preferred_digest_time is not None:
        update["preferred_digest_time"] = payload.preferred_digest_time
    if payload.hide_unknown_experience is not None:
        update["hide_unknown_experience"] = payload.hide_unknown_experience
    if not update:
        return {"status": "ok"}  # nothing to change

    try:
        db.table("users").update(update).eq("id", user_id).execute()
    except Exception as e:
        # hide_unknown_experience is a newer column — retry without it so a
        # pre-migration DB still saves the digest time.
        if "hide_unknown_experience" in update:
            try:
                slim = {k: v for k, v in update.items() if k != "hide_unknown_experience"}
                if slim:
                    db.table("users").update(slim).eq("id", user_id).execute()
                return {"status": "ok", "warning": "experience filter not saved — column not migrated yet"}
            except Exception:
                pass
        logger.error(f"Failed to update preferences for {user_id}: {e}")
        raise HTTPException(500, "Could not save preferences.")

    return {"status": "ok"}


@router.post("/{user_id}/matches/{match_id}/feedback")
async def submit_match_feedback(user_id: str, match_id: str, payload: FeedbackRequest, request: Request = None, t: str = Query("")):
    """
    Thumbs up/down on a generated resume — the cheapest real learning
    signal in the beta (docs/BETA_PRODUCT_LOG.md experiment #2). Verifies
    the match actually belongs to this user before writing, so one
    dashboard link can't overwrite another user's feedback.
    """
    _require_dashboard_token(user_id, t, request)
    if payload.feedback not in ALLOWED_FEEDBACK:
        raise HTTPException(400, "Feedback must be 'up' or 'down'.")
    if payload.reason not in ALLOWED_REASONS:
        raise HTTPException(400, "Unrecognized reason.")

    db = get_db()
    owns = db.table("user_jobs").select("id").eq("id", match_id).eq("user_id", user_id).execute()
    if not owns.data:
        raise HTTPException(404, "Match not found.")

    try:
        db.table("user_jobs").update({
            "feedback": payload.feedback,
            "feedback_reason": payload.reason or None,
            "feedback_at": datetime.now(timezone.utc).isoformat(),
        }).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Feedback write failed for match {match_id} ({e}) — feedback columns may be unmigrated.")
        raise HTTPException(500, "Couldn't save your feedback — try again in a moment.")

    return {"status": "ok"}


@router.post("/{user_id}/matches/{match_id}/job-feedback")
async def submit_job_feedback(user_id: str, match_id: str, payload: JobFeedbackRequest, request: Request = None, t: str = Query("")):
    """
    "This job isn't relevant to me" — a JOB-fit signal (distinct from the
    resume thumbs above). core/matcher.py reads these rows to exclude the
    same company and demote similar titles in future matching.
    """
    _require_dashboard_token(user_id, t, request)
    if payload.reason not in ALLOWED_JOB_REASONS:
        raise HTTPException(400, "Unrecognized reason.")

    db = get_db()
    owns = db.table("user_jobs").select("id").eq("id", match_id).eq("user_id", user_id).execute()
    if not owns.data:
        raise HTTPException(404, "Match not found.")

    try:
        db.table("user_jobs").update({
            "job_feedback": "not_relevant",
            "job_feedback_reason": payload.reason or None,
        }).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Job-feedback write failed for match {match_id} ({e}) — job_feedback columns may be unmigrated.")
        raise HTTPException(500, "Couldn't save that — try again in a moment.")

    return {"status": "ok"}


@router.post("/{user_id}/matches/{match_id}/applied")
async def mark_applied(user_id: str, match_id: str, payload: AppliedRequest, request: Request = None, t: str = Query("")):
    """
    User-asserted "I applied to this job" — the honest version of the
    Applications metric (docs/PRODUCT_STRATEGY_BETA.md: never display
    numbers we can't back). Toggling off reverts to 'emailed' (a safe,
    already-progressed state) rather than trying to reconstruct history.
    """
    _require_dashboard_token(user_id, t, request)
    db = get_db()
    owns = db.table("user_jobs").select("id").eq("id", match_id).eq("user_id", user_id).execute()
    if not owns.data:
        raise HTTPException(404, "Match not found.")

    update = (
        {"status": "applied", "applied_at": datetime.now(timezone.utc).isoformat()}
        if payload.applied
        else {"status": "emailed", "applied_at": None}
    )
    try:
        db.table("user_jobs").update(update).eq("id", match_id).execute()
    except Exception as e:
        logger.error(f"   Applied write failed for match {match_id}: {e}")
        raise HTTPException(500, "Couldn't save that — try again in a moment.")

    return {"status": "ok", "applied": payload.applied}


# Application tracker — strictly user-asserted transitions. "" clears the
# status (back to just "applied_at" from the Applied button).
ALLOWED_APPLICATION_STATUSES = {"", "applied", "interviewing", "offer", "rejected"}


class ApplicationStatusRequest(BaseModel):
    status: str


class CoverLetterRequest(BaseModel):
    regenerate: bool = False


async def _generate_resume_task(user_id: str, match_id: str, force: bool = False) -> None:
    """Background: tailored resume text, then its PDF. Each half best-effort."""
    try:
        from core.optimizer import run_optimizer_for_match
        ok = await run_optimizer_for_match(user_id, match_id, force=force)
        if not ok:
            logger.warning(f"   On-demand resume generation produced nothing for match {match_id}")
            return
    except Exception as e:
        logger.error(f"   On-demand resume generation failed for match {match_id}: {e}")
        return
    try:
        from core.pdf_generator import generate_pdf_for_match
        await generate_pdf_for_match(match_id)
    except Exception as e:
        logger.warning(f"   On-demand PDF render failed for match {match_id} (resume text saved): {e}")


class GenerateResumeRequest(BaseModel):
    # The improve-then-rebuild loop: after updating their profile from a
    # Fit Check's suggestions, the user rebuilds this job's existing resume
    # from the new profile instead of being told "already generated".
    regenerate: bool = False


@router.post("/{user_id}/matches/{match_id}/generate-resume")
async def generate_resume_on_demand(
    user_id: str,
    match_id: str,
    payload: GenerateResumeRequest | None = None,
    request: Request = None,
    t: str = Query(""),
):
    """
    Per-job "Generate Tailored Resume" — runs inline for serverless reliability.
    """
    _require_dashboard_token(user_id, t, request)
    regenerate = bool(payload and payload.regenerate)
    db = get_db()

    owns = (
        db.table("user_jobs")
        .select("id, optimized_resume_text, pdf_url")
        .eq("id", match_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not owns.data:
        raise HTTPException(404, "Match not found.")
    row = owns.data[0]
    if row.get("optimized_resume_text") and not regenerate:
        return {"status": "already_generated", "message": "This match already has a tailored resume."}

    # Daily cap: pipeline quota (or admin override) + on-demand bonus.
    try:
        user_resp = db.table("users").select("resume_quota_override").eq("id", user_id).single().execute()
        override = (user_resp.data or {}).get("resume_quota_override")
    except Exception:
        override = None
    quota = (override if override is not None else settings.ai_jobs_per_user) + settings.on_demand_resume_bonus_per_day

    from datetime import date as _date
    today = _date.today().isoformat()
    generated_today = (
        db.table("user_jobs")
        .select("id, optimized_resume_text")
        .eq("user_id", user_id)
        .eq("digest_date", today)
        .not_.is_("optimized_resume_text", "null")
        .execute()
    )
    if len(generated_today.data or []) >= quota:
        raise HTTPException(
            429,
            "You've used today's tailored-resume allowance — more unlock tomorrow morning.",
        )

    await _generate_resume_task(user_id, match_id, regenerate)
    return {"status": "done", "message": "Your tailored resume is ready."}


@router.post("/{user_id}/matches/{match_id}/generate-cover-letter")
async def generate_cover_letter_on_demand(user_id: str, match_id: str, payload: CoverLetterRequest, request: Request = None, t: str = Query("")):
    """
    On-demand cover letter for a specific job — never automatic (a full
    extra AI call per match; docs/PRODUCT_STRATEGY_BETA.md keeps costs
    honest). Returns the existing letter unless regenerate=true; capped
    per user per day.
    """
    _require_dashboard_token(user_id, t, request)
    db = get_db()

    owns = (
        db.table("user_jobs")
        .select("id, job_id, cover_letter_text")
        .eq("id", match_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not owns.data:
        raise HTTPException(404, "Match not found.")
    row = owns.data[0]

    if row.get("cover_letter_text") and not payload.regenerate:
        return {"status": "ok", "cover_letter": row["cover_letter_text"], "cached": True}

    if not check_budget(f"cover_letter_{user_id}", settings.cover_letters_per_user_daily):
        raise HTTPException(429, "You've used today's cover-letter allowance — more unlock tomorrow.")

    user_resp = db.table("users").select("name, resume_text").eq("id", user_id).single().execute()
    user = user_resp.data or {}
    if not user.get("resume_text"):
        raise HTTPException(400, "Add your resume first — the cover letter is written from it.")

    job_resp = db.table("jobs").select("title, company, description").eq("id", row["job_id"]).single().execute()
    job = job_resp.data
    if not job:
        raise HTTPException(404, "The job posting for this match is no longer available.")

    from core.optimizer import generate_cover_letter
    try:
        letter = await generate_cover_letter(
            name=user.get("name", "Applicant"),
            resume_text=user["resume_text"],
            job_title=job["title"],
            company=job["company"],
            job_description=job.get("description", ""),
        )
    except Exception as e:
        logger.error(f"   Cover-letter generation failed for match {match_id}: {e}")
        raise HTTPException(503, "Couldn't generate the letter right now — try again in a minute.")

    try:
        db.table("user_jobs").update({"cover_letter_text": letter}).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Couldn't store cover letter for match {match_id}: {e}")

    return {"status": "ok", "cover_letter": letter, "cached": False}


@router.patch("/{user_id}/matches/{match_id}/application-status")
async def update_application_status(user_id: str, match_id: str, payload: ApplicationStatusRequest, request: Request = None, t: str = Query("")):
    """
    User-asserted application progress (applied → interviewing → offer /
    rejected). Same honesty rule as the Applied button: we only ever show
    what the user themselves told us, never inferred pipeline stages.
    """
    _require_dashboard_token(user_id, t, request)
    status = (payload.status or "").strip()
    if status not in ALLOWED_APPLICATION_STATUSES:
        raise HTTPException(400, "Unrecognized status.")

    db = get_db()
    owns = db.table("user_jobs").select("id").eq("id", match_id).eq("user_id", user_id).execute()
    if not owns.data:
        raise HTTPException(404, "Match not found.")

    update = {
        "application_status": status or None,
        "application_status_updated_at": datetime.now(timezone.utc).isoformat() if status else None,
    }
    try:
        db.table("user_jobs").update(update).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Application-status write failed for match {match_id} ({e}) — columns may be unmigrated.")
        raise HTTPException(500, "Couldn't save that — try again in a moment.")

    return {"status": "ok", "application_status": status or None}


@router.post("/{user_id}/matches/{match_id}/retry-pdf")
async def retry_pdf(user_id: str, match_id: str, request: Request = None, t: str = Query("")):
    """
    TICKET-020: Retry PDF rendering inline from already-generated resume text.
    """
    _require_dashboard_token(user_id, t, request)
    db = get_db()
    owns = (
        db.table("user_jobs")
        .select("id, optimized_resume_text")
        .eq("id", match_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not owns.data:
        raise HTTPException(404, "Match not found.")
    if not owns.data[0].get("optimized_resume_text"):
        raise HTTPException(400, "This match doesn't have a tailored resume to render yet.")

    from core.pdf_generator import generate_pdf_for_match
    pdf_url = await generate_pdf_for_match(match_id)
    return {"status": "done" if pdf_url else "failed", "pdf_url": pdf_url}


# ── AI Application Review — add your own job, review it, then decide ──────────
# The advisor-workflow feature: instead of only analyzing jobs the pipeline
# fetched, a user can bring a job THEY found (link / screenshot / pasted
# text), review what we extracted from it, and get the recruiter verdict +
# improvement suggestions BEFORE spending a resume generation on it.

_JOB_ANALYSIS_BUDGET_MSG = (
    "You've used today's job-analysis allowance — more unlock tomorrow."
)

# Magic-byte sniffing, same never-trust-the-extension rule as resume uploads
# (resumes.py _sniff_extension). WebP is RIFF????WEBP — bytes 0-3 and 8-11.
_IMAGE_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
)
_MAX_IMAGE_BYTES = 5 * 1024 * 1024  # same 5MB cap as resume uploads


def _sniff_image_mime(content: bytes) -> str | None:
    for signature, mime in _IMAGE_SIGNATURES:
        if content.startswith(signature):
            return mime
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None


async def _run_recruiter_eval(db, user_id: str, job: dict, match_id: str) -> dict | None:
    """Shared by confirm + analyze: run the eval, persist it on the match
    row (best-effort, same contract as optimizer._store_recruiter_eval)."""
    user_resp = (
        db.table("users")
        .select("resume_text, target_roles, experience_level")
        .eq("id", user_id)
        .single()
        .execute()
    )
    from core.recruiter import evaluate_match
    eval_result = await evaluate_match(user_resp.data or {}, job)
    if eval_result is not None:
        try:
            db.table("user_jobs").update({"recruiter_eval": eval_result}).eq("id", match_id).execute()
        except Exception as e:
            logger.info(f"   Couldn't store recruiter_eval ({e}) — run the recruiter_eval column migration.")
    return eval_result


@router.post("/{user_id}/job-intake/extract")
async def job_intake_extract(
    user_id: str,
    request: Request = None,
    t: str = Query(""),
    url: str = Form(""),
    text: str = Form(""),
    image: UploadFile | None = File(None),
):
    """
    Step 1 of add-a-job: raw material (link / pasted text / screenshot) →
    structured draft for the user to REVIEW. Writes nothing to the
    database — the user hasn't confirmed anything yet.
    """
    _require_dashboard_token(user_id, t, request)

    if not check_budget(f"job_analysis_{user_id}", settings.job_analyses_per_user_daily):
        raise HTTPException(429, _JOB_ANALYSIS_BUDGET_MSG)

    url = (url or "").strip()
    raw_text = (text or "").strip()

    from core.job_intake import (
        MIN_USEFUL_PAGE_CHARS,
        extract_job_draft,
        extract_text_from_image,
        fetch_rendered_page_text,
    )

    # Source priority: pasted text is what the user deliberately gave us;
    # a URL fetch is free; the vision call is the most expensive and least
    # reliable, so it's last.
    from_url = False
    if not raw_text and url:
        from_url = True
        from jobs.fetchers import fetch_job_page_text
        raw_text = await fetch_job_page_text(url)
        if len(raw_text) < MIN_USEFUL_PAGE_CHARS:
            # Most modern ATS pages only render the posting via client-side
            # JavaScript — a real browser gets what the plain fetch can't.
            rendered = await fetch_rendered_page_text(url)
            if len(rendered) > len(raw_text):
                raw_text = rendered
        if len(raw_text) < MIN_USEFUL_PAGE_CHARS:
            raise HTTPException(
                422,
                "That page wouldn't show us the job — it probably needs a login. "
                "Copy the posting's text (or take a screenshot) and paste that instead.",
            )

    if not raw_text and image is not None:
        content = await image.read()
        if len(content) > _MAX_IMAGE_BYTES:
            raise HTTPException(400, "That screenshot is over 5MB — crop it to just the job posting.")
        mime = _sniff_image_mime(content)
        if mime is None:
            raise HTTPException(400, "That file doesn't look like a PNG, JPEG, or WebP image.")
        raw_text = await extract_text_from_image(content, mime) or ""
        if not raw_text:
            raise HTTPException(
                422, "We couldn't read the screenshot — paste the job description text instead."
            )

    if not raw_text:
        raise HTTPException(
            400,
            "We couldn't read anything from that — paste the job description text instead.",
        )

    draft, failure = await extract_job_draft(raw_text)
    if draft is None:
        if failure == "ai_unavailable":
            raise HTTPException(
                503, "The AI reader is busy right now — try again in a minute, or paste the details manually."
            )
        # The AI answered but found no posting in what we read — retrying
        # won't help; the CONTENT is the problem (login wall / not a job).
        raise HTTPException(
            422,
            "We couldn't find a job posting in that — the page may need a login. "
            "Copy the posting's text (or take a screenshot) and paste that instead."
            if from_url
            else "That didn't look like a complete job posting — paste the full posting, including the job title.",
        )

    # Which fields need the user's attention on the review screen.
    missing = [k for k in ("title", "company", "location") if not draft.get(k)]
    return {"status": "ok", "draft": draft, "missing": missing, "url": url or None}


class JobConfirmRequest(BaseModel):
    title: str
    description: str
    company: str | None = None
    location: str | None = None
    url: str | None = None
    salary_min: int | None = None
    salary_max: int | None = None
    employment_type: str | None = None
    is_remote: bool = False


@router.post("/{user_id}/job-intake/confirm")
async def job_intake_confirm(user_id: str, payload: JobConfirmRequest, request: Request = None, t: str = Query("")):
    """
    Step 2 of add-a-job: the user has reviewed/corrected the extracted
    details. Store the job + match, run the recruiter analysis, and hand
    back the verdict — the Generate Resume / Cover Letter CTAs then use
    the returned match_id against the existing endpoints.
    """
    _require_dashboard_token(user_id, t, request)

    title = (payload.title or "").strip()
    description = (payload.description or "").strip()
    if not title or not description:
        raise HTTPException(400, "The job needs at least a title and its description text.")

    if not check_budget(f"job_analysis_{user_id}", settings.job_analyses_per_user_daily):
        raise HTTPException(429, _JOB_ANALYSIS_BUDGET_MSG)

    db = get_db()
    url = (payload.url or "").strip()

    # Reuse the fetched-jobs row when this URL is already in the job store
    # (source_url is the global dedup key) — the analysis then attaches to
    # the same job every other user's matches reference.
    job_row = None
    if url:
        existing = db.table("jobs").select("*").eq("source_url", url).execute()
        if existing.data:
            job_row = existing.data[0]

    if job_row is None:
        from uuid import uuid4
        from jobs.fetchers import normalize_job
        new_id = str(uuid4())
        job = normalize_job(
            source="user_submitted",
            external_id=new_id,
            title=title,
            company=(payload.company or "").strip(),
            location=(payload.location or "").strip(),
            description=description,
            # source_url is UNIQUE NOT NULL — text/screenshot submissions
            # get a synthetic one so two users pasting the same text don't
            # collide on an empty string.
            source_url=url or f"user-submitted:{new_id}",
            salary_min=payload.salary_min,
            salary_max=payload.salary_max,
            employment_type=(payload.employment_type or "").strip() or None,
            is_remote=payload.is_remote,
        )
        try:
            inserted = db.table("jobs").insert(job).execute()
            job_row = (inserted.data or [None])[0]
        except Exception:
            # Lost a race on source_url (two tabs, or another user adding
            # the same posting) — the row exists now, use it.
            if url:
                existing = db.table("jobs").select("*").eq("source_url", url).execute()
                job_row = (existing.data or [None])[0]
        if job_row is None:
            raise HTTPException(500, "Couldn't save that job — try again in a moment.")

    # One match row per user+job+day (same key the pipeline upserts on).
    from datetime import date as _date
    today = _date.today().isoformat()
    existing_match = (
        db.table("user_jobs")
        .select("id")
        .eq("user_id", user_id)
        .eq("job_id", job_row["id"])
        .eq("digest_date", today)
        .execute()
    )
    if existing_match.data:
        match_id = existing_match.data[0]["id"]
    else:
        created = (
            db.table("user_jobs")
            .insert({
                "user_id": user_id,
                "job_id": job_row["id"],
                "digest_date": today,
                "status": "matched",
                # match_score deliberately left NULL: no pipeline scoring ran
                # for this pair, and the recruiter verdict below is the honest
                # surface — never a made-up percentage.
            })
            .execute()
        )
        if not created.data:
            raise HTTPException(500, "Couldn't save that job — try again in a moment.")
        match_id = created.data[0]["id"]

    eval_result = await _run_recruiter_eval(db, user_id, job_row, match_id)
    return {
        "status": "ok",
        "match_id": match_id,
        "job": {
            "id": job_row["id"],
            "title": job_row.get("title"),
            "company": job_row.get("company"),
            "location": job_row.get("location"),
            "source": job_row.get("source"),
        },
        "recruiter_eval": eval_result,
        "eval_pending": eval_result is None,
    }


class AnalyzeRequest(BaseModel):
    regenerate: bool = False


@router.post("/{user_id}/matches/{match_id}/analyze")
async def analyze_match(user_id: str, match_id: str, payload: AnalyzeRequest, request: Request = None, t: str = Query("")):
    """
    On-demand recruiter analysis for a pipeline-found match. The pipeline
    only evaluates the top few matches it generates resumes for — this
    lets the user ask "should I apply?" about any other job on their
    dashboard BEFORE spending a resume generation on it.
    """
    _require_dashboard_token(user_id, t, request)
    db = get_db()

    owns = (
        db.table("user_jobs")
        .select("id, job_id, recruiter_eval")
        .eq("id", match_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not owns.data:
        raise HTTPException(404, "Match not found.")
    row = owns.data[0]

    if row.get("recruiter_eval") and not payload.regenerate:
        return {"status": "ok", "recruiter_eval": row["recruiter_eval"], "cached": True}

    if not check_budget(f"job_analysis_{user_id}", settings.job_analyses_per_user_daily):
        raise HTTPException(429, _JOB_ANALYSIS_BUDGET_MSG)

    job_resp = db.table("jobs").select("title, company, description").eq("id", row["job_id"]).single().execute()
    if not job_resp.data:
        raise HTTPException(404, "The job posting for this match is no longer available.")

    eval_result = await _run_recruiter_eval(db, user_id, job_resp.data, match_id)
    if eval_result is None:
        raise HTTPException(503, "The AI recruiter is busy right now — try again in a minute.")
    return {"status": "ok", "recruiter_eval": eval_result, "cached": False}


# ── Fit Check round: save-for-later, decision notes, cover-letter edits ───────

def _require_owned_match(db, user_id: str, match_id: str) -> None:
    owns = db.table("user_jobs").select("id").eq("id", match_id).eq("user_id", user_id).execute()
    if not owns.data:
        raise HTTPException(404, "Match not found.")


class SaveRequest(BaseModel):
    saved: bool = True


@router.post("/{user_id}/matches/{match_id}/save")
async def save_match(user_id: str, match_id: str, payload: SaveRequest, request: Request = None, t: str = Query("")):
    """Shortlist toggle — users collect jobs first and apply later; this is
    the 'later' bucket. Same user-asserted-only philosophy as Applied."""
    _require_dashboard_token(user_id, t, request)
    db = get_db()
    _require_owned_match(db, user_id, match_id)

    update = {"saved_at": datetime.now(timezone.utc).isoformat() if payload.saved else None}
    try:
        db.table("user_jobs").update(update).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Save write failed for match {match_id} ({e}) — saved_at column may be unmigrated.")
        raise HTTPException(500, "Couldn't save that — try again in a moment.")
    return {"status": "ok", "saved": payload.saved}


class NotesRequest(BaseModel):
    text: str = ""


_MAX_NOTES_CHARS = 2000


@router.patch("/{user_id}/matches/{match_id}/notes")
async def update_notes(user_id: str, match_id: str, payload: NotesRequest, request: Request = None, t: str = Query("")):
    """The user's own memory on a job ('recruiter contacted me', 'need visa
    clarity') — context the AI can't know. Empty text clears the note."""
    _require_dashboard_token(user_id, t, request)
    text = (payload.text or "").strip()[:_MAX_NOTES_CHARS]
    db = get_db()
    _require_owned_match(db, user_id, match_id)

    try:
        db.table("user_jobs").update({"user_notes": text or None}).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Notes write failed for match {match_id} ({e}) — user_notes column may be unmigrated.")
        raise HTTPException(500, "Couldn't save that note — try again in a moment.")
    return {"status": "ok", "notes": text or None}


class CoverLetterEditRequest(BaseModel):
    text: str


_MAX_COVER_LETTER_CHARS = 10_000


@router.patch("/{user_id}/matches/{match_id}/cover-letter")
async def edit_cover_letter(user_id: str, match_id: str, payload: CoverLetterEditRequest, request: Request = None, t: str = Query("")):
    """Persist the user's edits to their cover letter — no one sends 100%
    AI-written text, and losing tweaks on every modal close forced them to
    re-edit each time. Regenerate still overwrites with a fresh draft."""
    _require_dashboard_token(user_id, t, request)
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(400, "The letter can't be empty — use Regenerate for a fresh draft instead.")
    db = get_db()
    _require_owned_match(db, user_id, match_id)

    try:
        db.table("user_jobs").update({"cover_letter_text": text[:_MAX_COVER_LETTER_CHARS]}).eq("id", match_id).execute()
    except Exception as e:
        logger.warning(f"   Cover-letter edit failed for match {match_id} ({e}).")
        raise HTTPException(500, "Couldn't save your edits — try again in a moment.")
    return {"status": "ok"}
@router.post("/{user_id}/resume/plain-download")
async def generate_plain_resume(user_id: str, request: Request = None, t: str = Query("")):
    """
    On-demand plain resume generation — no AI optimization, just the user's
    base profile formatted into a nice PDF using their chosen template.
    """
    _require_dashboard_token(user_id, t, request)
    
    # We will just kick off a background task or run it inline?
    # Because it uses Playwright, running it inline might block if it takes 10s.
    # But returning a URL requires waiting. Wait, maybe we just await it?
    # Playwright is async, so `await generate_plain_pdf(user_id)` is fine, 
    # but it could timeout. Let's do it inline for now, it's a direct user action.
    from core.pdf_generator import generate_plain_pdf
    
    try:
        pdf_url = await generate_plain_pdf(user_id)
        if not pdf_url:
            raise HTTPException(400, "Could not generate resume. Make sure your profile has resume text.")
        return {"status": "ok", "pdf_url": pdf_url}
    except Exception as e:
        logger.error(f"   ❌ Plain PDF generation failed for user {user_id}: {e}")
        raise HTTPException(500, "Couldn't generate the PDF right now — try again in a minute.")


_STOPWORDS = {
    "about", "above", "across", "after", "against", "along", "also", "among", "and",
    "any", "are", "around", "because", "been", "before", "being", "below", "between",
    "both", "build", "building", "but", "can", "company", "could", "day", "days",
    "degree", "description", "develop", "developing", "each", "either", "ensure",
    "every", "experience", "for", "from", "full", "good", "great", "have", "having",
    "help", "her", "here", "his", "how", "ideal", "including", "into", "job", "join",
    "just", "keep", "know", "knowledge", "large", "like", "looking", "make", "making",
    "many", "may", "more", "most", "must", "need", "new", "not", "now", "one", "only",
    "opportunity", "other", "our", "out", "over", "own", "part", "people", "per",
    "plus", "position", "preferred", "product", "products", "provide", "related",
    "required", "requirements", "responsibilities", "role", "same", "see", "should",
    "skills", "some", "strong", "such", "support", "team", "teams", "than", "that",
    "the", "their", "them", "then", "there", "these", "they", "this", "those",
    "through", "time", "under", "understanding", "until", "use", "using", "very",
    "want", "was", "way", "well", "were", "what", "when", "where", "which", "while",
    "who", "will", "with", "within", "without", "work", "working", "would", "year",
    "years", "you", "your",
}


def _extract_job_keywords(title: str, description: str, limit: int = 24) -> list[str]:
    """Extract distinct domain/skill keywords from job title + description."""
    import re
    from collections import Counter

    text = f"{title or ''} {title or ''} {description or ''}".lower()
    tokens = re.findall(r"[a-z][a-z0-9\+\.#\-]{1,24}", text)
    counts: Counter[str] = Counter()
    for tok in tokens:
        clean = tok.strip(".-")
        if len(clean) < 2 or clean in _STOPWORDS or clean.isdigit():
            continue
        counts[clean] += 1
    return [word for word, _ in counts.most_common(limit)]


def _compute_keyword_match(resume_text: str, keywords: list[str]) -> tuple[int, list[str], list[str]]:
    """Return (percentage 0-100, matched_terms, missing_terms)."""
    if not keywords:
        return 75, [], []
    lower_resume = (resume_text or "").lower()
    matched = [kw for kw in keywords if kw in lower_resume]
    missing = [kw for kw in keywords if kw not in lower_resume]
    pct = min(99, max(10, round((len(matched) / len(keywords)) * 100)))
    return pct, matched, missing


class ResumeEditRequest(BaseModel):
    resume_text: str
    template_name: str | None = None


_MAX_RESUME_CHARS = 25_000


@router.get("/{user_id}/matches/{match_id}/resume")
async def get_match_resume_for_editor(
    user_id: str,
    match_id: str,
    request: Request = None,
    t: str = Query(""),
):
    """Return editable resume text, job details, and extracted keywords for live match %."""
    _require_dashboard_token(user_id, t, request)
    db = get_db()
    _require_owned_match(db, user_id, match_id)

    row_resp = (
        db.table("user_jobs")
        .select("id, optimized_resume_text, match_score, pdf_url, jobs(title, company, description)")
        .eq("id", match_id)
        .limit(1)
        .execute()
    )
    if not row_resp.data:
        raise HTTPException(404, "Match not found.")
    row = row_resp.data[0]
    job = row.get("jobs") or {}

    user_resp = (
        db.table("users")
        .select("resume_text, resume_template")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    user_row = (user_resp.data or [{}])[0]
    resume_text = row.get("optimized_resume_text") or user_row.get("resume_text") or ""
    keywords = _extract_job_keywords(job.get("title") or "", job.get("description") or "")
    live_pct, matched, missing = _compute_keyword_match(resume_text, keywords)

    return {
        "match_id": match_id,
        "resume_text": resume_text,
        "template_name": user_row.get("resume_template") or "professional",
        "pdf_url": row.get("pdf_url"),
        "job_title": job.get("title") or "",
        "company": job.get("company") or "",
        "job_keywords": keywords,
        "matched_terms": matched,
        "missing_terms": missing,
        "live_match_score": live_pct,
        "stored_match_score": row.get("match_score"),
    }


@router.patch("/{user_id}/matches/{match_id}/resume")
async def save_and_render_match_resume(
    user_id: str,
    match_id: str,
    payload: ResumeEditRequest,
    request: Request = None,
    t: str = Query(""),
):
    """Save user-edited resume text, regenerate clean PDF in Neon, and return new pdf_url + match score."""
    _require_dashboard_token(user_id, t, request)
    text = (payload.resume_text or "").strip()
    if not text:
        raise HTTPException(400, "Resume text cannot be empty.")
    text = text[:_MAX_RESUME_CHARS]

    db = get_db()
    _require_owned_match(db, user_id, match_id)

    row_resp = (
        db.table("user_jobs")
        .select("id, jobs(title, company, description)")
        .eq("id", match_id)
        .limit(1)
        .execute()
    )
    if not row_resp.data:
        raise HTTPException(404, "Match not found.")
    job = row_resp.data[0].get("jobs") or {}

    user_resp = (
        db.table("users")
        .select("name, email, location, target_roles, resume_template, linkedin_url, portfolio_url, github_url")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    user_row = (user_resp.data or [{}])[0]
    chosen_template = (
        payload.template_name
        if payload.template_name in {"professional", "modern", "classic", "minimal"}
        else (user_row.get("resume_template") or "professional")
    )

    from core.pdf_generator import render_resume_pdf_bytes, upload_pdf_bytes

    pdf_bytes = render_resume_pdf_bytes(
        user_name=user_row.get("name") or "Applicant",
        user_email=user_row.get("email") or "",
        job_title=job.get("title") or "",
        company=job.get("company") or "",
        resume_text=text,
        template_name=chosen_template,
        target_role=(user_row.get("target_roles") or [""])[0] if user_row.get("target_roles") else "",
        user_location=user_row.get("location") or "",
        linkedin_url=user_row.get("linkedin_url") or "",
        portfolio_url=user_row.get("portfolio_url") or "",
        github_url=user_row.get("github_url") or "",
    )
    storage_path = f"{user_id}/{match_id}.pdf"
    pdf_url = upload_pdf_bytes(pdf_bytes, storage_path)
    if not pdf_url:
        raise HTTPException(500, "Couldn't store the regenerated PDF — please try again.")

    keywords = _extract_job_keywords(job.get("title") or "", job.get("description") or "")
    live_pct, matched, missing = _compute_keyword_match(text, keywords)

    update_payload: dict = {
        "optimized_resume_text": text,
        "pdf_url": pdf_url,
        "status": "pdf_ready",
    }
    db.table("user_jobs").update(update_payload).eq("id", match_id).execute()

    return {
        "status": "ok",
        "pdf_url": pdf_url,
        "template_name": chosen_template,
        "live_match_score": live_pct,
        "matched_terms": matched,
        "missing_terms": missing,
    }
