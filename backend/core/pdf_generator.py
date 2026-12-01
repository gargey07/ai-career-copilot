"""
PDF Resume Generator — Serverless Pure-Python Edition (fpdf2)
─────────────────────────────────────────────────────────────
Converts AI-optimized resume text into clean, ATS-parseable PDFs using
pure-Python `fpdf2` (zero OS libraries, zero Chromium, ~20ms render) and
stores them in Neon `stored_files` (`bucket='resumes'`).

HTML preview (`render_resume_html`) still uses Jinja2 templates for the
live onboarding template picker (`POST /api/resumes/preview`).
"""
from __future__ import annotations

import asyncio
import logging
import re
from datetime import date
from pathlib import Path
from typing import Optional

from fpdf import FPDF
from jinja2 import Environment, FileSystemLoader

from core.config import get_settings
from database.neon_client import get_db, save_stored_file

logger = logging.getLogger(__name__)
settings = get_settings()

TEMPLATES_DIR = Path(__file__).parent.parent / "templates"

# Retained as an async lock for caller compatibility
_pdf_lock = asyncio.Lock()

_EMPTY_PARENS_RE = re.compile(r"\(\s*[-–—]?\s*\)")

_UNICODE_REPLACEMENTS = str.maketrans({
    "\u2014": "-",   # em dash
    "\u2013": "-",   # en dash
    "\u2212": "-",   # minus
    "\u2022": "-",   # bullet
    "\u25b8": ">",   # triangle bullet
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2026": "...",
    "\u00a0": " ",
    "\u00b7": "|",
})


def _pdf_safe(text: str) -> str:
    """Normalize Unicode punctuation so core PDF fonts never raise encoding errors."""
    cleaned = (text or "").translate(_UNICODE_REPLACEMENTS)
    cleaned = cleaned.replace("\u20b9", "Rs. ").replace("\u20ac", "EUR ").replace("\u00a3", "GBP ")
    return cleaned.encode("latin-1", "ignore").decode("latin-1")


def _strip_empty_parens(text: str) -> str:
    return _EMPTY_PARENS_RE.sub("", text).strip()


# ── Resume Text Parser ────────────────────────────────────────────────────────
def _parse_pipe_experience(lines: list[str]) -> list[dict]:
    blocks: list[dict] = []
    current: Optional[dict] = None
    for line in lines:
        line = _strip_empty_parens(line.strip())
        if not line:
            continue
        if "|" in line and not line.startswith(("-", "•", "▸", "*")):
            if current:
                blocks.append(current)
            parts = [p.strip() for p in line.split("|")]
            current = {
                "title": parts[0] if parts else "",
                "company": parts[1] if len(parts) > 1 else "",
                "dates": parts[2] if len(parts) > 2 else "",
                "bullets": [],
            }
        elif line.startswith(("-", "•", "▸", "*")) and current:
            bullet = re.sub(r"^[-•▸\*]\s*", "", line).strip()
            if bullet:
                current["bullets"].append(bullet)
        elif current and not current["bullets"] and not current["company"]:
            current["company"] = line
    if current:
        blocks.append(current)
    return blocks if any(b["title"] for b in blocks) else []


def _parse_experience_blocks(lines: list[str]) -> list[dict]:
    pipe_blocks = _parse_pipe_experience(lines)
    if pipe_blocks:
        return pipe_blocks

    blocks = []
    current: Optional[dict] = None
    for line in lines:
        line = _strip_empty_parens(line.strip())
        if not line:
            continue
        if re.match(r"^[A-Z][^•\-]{5,}(—|-–|–)\s*.+", line) or (
            len(line) < 80 and not line.startswith(("•", "-", "▸")) and "  " in line
        ):
            if current:
                blocks.append(current)
            dates_match = re.search(r"\((.+?)\)\s*$", line)
            dates = dates_match.group(1) if dates_match else ""
            clean_line = re.sub(r"\s*\(.+?\)\s*$", "", line).strip()
            parts = re.split(r"\s*[—–-]{1,2}\s*", clean_line, maxsplit=1)
            title = parts[0].strip()
            company = parts[1].strip() if len(parts) > 1 else ""
            current = {"title": title, "company": company, "dates": dates, "bullets": []}
        elif line.startswith(("•", "-", "▸", "*")) and current:
            bullet = re.sub(r"^[•\-▸\*]\s*", "", line).strip()
            if bullet:
                current["bullets"].append(bullet)
        elif current and current.get("title") and not current.get("company"):
            if not line.startswith(("•", "-", "▸")):
                current["company"] = line
    if current:
        blocks.append(current)
    return blocks


def _parse_skills(lines: list[str]) -> list[dict]:
    parsed = []
    for line in lines:
        line = line.strip()
        if ":" in line:
            label, _, value = line.partition(":")
            label, value = label.strip(), value.strip()
            if not value:
                label, value = "", label
            parsed.append({"label": label, "value": value})
        elif line:
            parsed.append({"label": "", "value": line})
    return parsed


def _parse_education_blocks(lines: list[str]) -> list[dict]:
    blocks = []
    for raw in lines:
        line = _strip_empty_parens(raw.strip())
        if not line:
            continue
        if "|" in line:
            parts = [p.strip() for p in line.split("|")]
            blocks.append({
                "degree": parts[0] if parts else "",
                "school": parts[1] if len(parts) > 1 else "",
                "year": parts[2] if len(parts) > 2 else "",
            })
            continue
        year_match = re.search(r"\((\d{4}[\-–]\d{4}|\d{4})\)", line)
        year = year_match.group(1) if year_match else ""
        clean = re.sub(r"\s*\(\d{4}[\-–]?\d{0,4}\)\s*$", "", line).strip()
        parts = re.split(r"\s*[—–-]{1,2}\s*", clean, maxsplit=1)
        degree = parts[0].strip()
        school = parts[1].strip() if len(parts) > 1 else ""
        if school and school.lower() in degree.lower():
            school = ""
        blocks.append({"degree": degree, "school": school, "year": year})
    return blocks


def _parse_project_blocks(lines: list[str]) -> list[dict]:
    blocks: list[dict] = []
    current: Optional[dict] = None
    for line in lines:
        line = _strip_empty_parens(line.strip())
        if not line:
            continue
        if "|" in line and not line.startswith(("-", "•", "▸", "*")):
            if current:
                blocks.append(current)
            parts = [p.strip() for p in line.split("|")]
            current = {
                "name": parts[0] if parts else "",
                "tech": parts[1] if len(parts) > 1 else "",
                "meta": parts[2] if len(parts) > 2 else "",
                "bullets": [],
            }
        elif line.startswith(("•", "-", "▸", "*")):
            bullet = re.sub(r"^[•\-▸\*]\s*", "", line).strip()
            if bullet:
                if current is None:
                    current = {"name": "", "tech": "", "meta": "", "bullets": []}
                current["bullets"].append(bullet)
        else:
            if current:
                blocks.append(current)
            current = {"name": line, "tech": "", "meta": "", "bullets": []}
    if current:
        blocks.append(current)
    return blocks


def parse_resume_sections(resume_text: str) -> dict:
    section_headers = {
        "SUMMARY": "summary",
        "PROFESSIONAL SUMMARY": "summary",
        "PROFILE": "summary",
        "PROFESSIONAL EXPERIENCE": "experience",
        "EXPERIENCE": "experience",
        "WORK EXPERIENCE": "experience",
        "PROJECTS": "projects",
        "KEY PROJECTS": "projects",
        "SELECTED PROJECTS": "projects",
        "SKILLS": "skills",
        "TECHNICAL SKILLS": "skills",
        "CORE SKILLS": "skills",
        "EDUCATION": "education",
        "CERTIFICATIONS": "certifications",
        "CERTIFICATES": "certifications",
        "ACHIEVEMENTS": "certifications",
    }
    result = {
        "summary": "",
        "experience_lines": [],
        "projects_lines": [],
        "skills_lines": [],
        "education_lines": [],
        "certifications_lines": [],
    }
    current_section = None
    current_lines: list[str] = []

    def flush():
        nonlocal current_lines
        if current_section == "summary" or (current_section is None and not result["summary"]):
            result["summary"] = " ".join(l.strip() for l in current_lines if l.strip())
        elif current_section == "experience":
            result["experience_lines"] = [l for l in current_lines if l.strip()]
        elif current_section == "projects":
            result["projects_lines"] = [l for l in current_lines if l.strip()]
        elif current_section == "skills":
            result["skills_lines"] = [l for l in current_lines if l.strip()]
        elif current_section == "education":
            result["education_lines"] = [l for l in current_lines if l.strip()]
        elif current_section == "certifications":
            result["certifications_lines"] = [l for l in current_lines if l.strip()]
        current_lines = []

    for line in resume_text.split("\n"):
        upper = line.strip().upper().rstrip(":")
        matched = section_headers.get(upper)
        if matched:
            flush()
            current_section = matched
        else:
            current_lines.append(line)
    flush()

    exp_blocks = _parse_experience_blocks(result["experience_lines"])
    proj_blocks = _parse_project_blocks(result["projects_lines"])
    skills_parsed = _parse_skills(result["skills_lines"])
    edu_blocks = _parse_education_blocks(result["education_lines"])

    return {
        "summary": result["summary"],
        "experience_blocks": exp_blocks if exp_blocks else None,
        "project_blocks": proj_blocks if proj_blocks else None,
        "skills_parsed": skills_parsed if skills_parsed else None,
        "education_blocks": edu_blocks if edu_blocks else None,
        "certifications_lines": result["certifications_lines"] or None,
        "experience_raw": "\n".join(result["experience_lines"]) if not exp_blocks else None,
        "skills_raw": "\n".join(result["skills_lines"]) if not skills_parsed else None,
        "education_raw": "\n".join(result["education_lines"]) if not edu_blocks else None,
    }


def _short_link(url: str) -> str:
    text = (url or "").strip()
    if not text:
        return ""
    text = re.sub(r"^https?://", "", text)
    text = re.sub(r"^www\.", "", text)
    return text.rstrip("/")


# ── HTML Preview (used by onboarding template picker) ─────────────────────────
def render_resume_html(
    user_name: str,
    user_email: str,
    job_title: str,
    company: str,
    resume_text: str,
    template_name: str = "modern",
    target_role: str = "",
    user_location: str = "",
    linkedin_url: str = "",
    portfolio_url: str = "",
    github_url: str = "",
) -> str:
    env = Environment(loader=FileSystemLoader(str(TEMPLATES_DIR)))
    template = env.get_template(f"resume_{template_name}.html")
    sections = parse_resume_sections(resume_text)
    return template.render(
        user_name=user_name,
        user_email=user_email,
        job_title=job_title,
        company=company,
        target_role=target_role or job_title,
        user_location=user_location,
        linkedin_url=linkedin_url,
        linkedin_label=_short_link(linkedin_url),
        portfolio_url=portfolio_url,
        portfolio_label=_short_link(portfolio_url),
        github_url=github_url,
        github_label=_short_link(github_url),
        today=date.today().strftime("%B %d, %Y"),
        **sections,
    )


# ── Pure-Python PDF Rendering (fpdf2) ─────────────────────────────────────────
def render_resume_pdf_bytes(
    user_name: str,
    user_email: str,
    job_title: str,
    company: str,
    resume_text: str,
    template_name: str = "professional",
    target_role: str = "",
    user_location: str = "",
    linkedin_url: str = "",
    portfolio_url: str = "",
    github_url: str = "",
) -> bytes:
    """Render structured resume text into a clean A4 PDF using fpdf2."""
    style = template_name if template_name in {"professional", "modern", "classic", "minimal"} else "professional"
    sections = parse_resume_sections(resume_text)

    is_serif = style in {"professional", "classic"}
    font_family = "Times" if is_serif else "Helvetica"
    accent_rgb = {
        "professional": (17, 17, 17),
        "classic": (17, 17, 17),
        "modern": (48, 43, 99),
        "minimal": (245, 158, 11),
    }[style]
    body_rgb = (26, 26, 46) if style == "modern" else (15, 47, 58) if style == "minimal" else (25, 25, 25)
    muted_rgb = (100, 116, 139) if style == "minimal" else (85, 85, 85)

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15.0)
    margin_x = 16.0
    pdf.set_margins(margin_x, 15.0, margin_x)
    pdf.add_page()
    content_w = pdf.w - 2 * margin_x

    contact_items = [
        _pdf_safe(x)
        for x in [
            user_email,
            user_location,
            _short_link(linkedin_url),
            _short_link(portfolio_url),
            _short_link(github_url),
        ]
        if x
    ]
    safe_name = _pdf_safe(user_name or "Applicant")
    safe_role = _pdf_safe(target_role or job_title or "")

    # ── Header variants ──────────────────────────────────────
    if style == "modern":
        contact_line = "  |  ".join(contact_items)
        # Estimate wrapped contact height so the banner never clips multi-line contact details
        pdf.set_font(font_family, "", 9.0)
        contact_lines = max(1, len(pdf.multi_cell(content_w, 4.8, contact_line, dry_run=True, output="LINES"))) if contact_line else 0
        banner_h = 20.0 + (6.0 if safe_role else 0.0) + (contact_lines * 4.8 + 3.0 if contact_lines else 0.0)
        pdf.set_fill_color(30, 27, 75)
        pdf.rect(0, 0, pdf.w, banner_h, style="F")
        pdf.set_xy(margin_x, 8.0)
        pdf.set_text_color(255, 255, 255)
        pdf.set_font(font_family, "B", 20)
        pdf.multi_cell(content_w, 8.2, safe_name)
        if safe_role:
            pdf.set_font(font_family, "", 10)
            pdf.set_text_color(215, 215, 240)
            pdf.cell(content_w, 5.5, safe_role.upper(), new_x="LMARGIN", new_y="NEXT")
        if contact_line:
            pdf.set_font(font_family, "", 9.0)
            pdf.set_text_color(220, 220, 235)
            pdf.multi_cell(content_w, 4.8, contact_line)
        pdf.set_y(banner_h + 6.5)

    elif style == "classic":
        pdf.set_text_color(*body_rgb)
        pdf.set_font(font_family, "B", 19)
        pdf.multi_cell(content_w, 8.2, safe_name, align="C")
        if safe_role:
            pdf.set_font(font_family, "I", 10.5)
            pdf.set_text_color(*muted_rgb)
            pdf.cell(content_w, 5.5, safe_role, align="C", new_x="LMARGIN", new_y="NEXT")
        if contact_items:
            pdf.set_font(font_family, "", 9.0)
            pdf.set_text_color(*muted_rgb)
            pdf.multi_cell(content_w, 4.8, "  |  ".join(contact_items), align="C")
        y_line = pdf.get_y() + 2.5
        pdf.set_draw_color(17, 17, 17)
        pdf.set_line_width(0.6)
        pdf.line(margin_x, y_line, pdf.w - margin_x, y_line)
        pdf.set_y(y_line + 5.0)

    elif style == "minimal":
        top_y = pdf.get_y()
        pdf.set_xy(margin_x + 4.5, top_y)
        pdf.set_text_color(*body_rgb)
        pdf.set_font(font_family, "B", 18.5)
        pdf.multi_cell(content_w - 4.5, 8.0, safe_name)
        if safe_role:
            pdf.set_x(margin_x + 4.5)
            pdf.set_font(font_family, "B", 10.0)
            pdf.set_text_color(180, 83, 9)
            pdf.cell(content_w - 4.5, 5.5, safe_role, new_x="LMARGIN", new_y="NEXT")
        if contact_items:
            pdf.set_x(margin_x + 4.5)
            pdf.set_font(font_family, "", 9.0)
            pdf.set_text_color(*muted_rgb)
            pdf.multi_cell(content_w - 4.5, 4.8, "  |  ".join(contact_items))
        end_y = pdf.get_y()
        pdf.set_fill_color(*accent_rgb)
        pdf.rect(margin_x, top_y, 1.4, max(13.0, end_y - top_y), style="F")
        pdf.set_y(end_y + 5.0)

    else:  # professional (Jake's Resume layout — wrapping-safe columns)
        top_y = pdf.get_y()
        left_w = content_w * 0.56
        gap_w = content_w * 0.03
        right_w = content_w - left_w - gap_w
        pdf.set_text_color(*body_rgb)
        pdf.set_font(font_family, "B", 18.5)
        pdf.multi_cell(left_w, 8.0, safe_name)
        if safe_role:
            pdf.set_font(font_family, "I", 10.2)
            pdf.set_text_color(*muted_rgb)
            pdf.multi_cell(left_w, 5.2, safe_role)
        left_end = pdf.get_y()

        pdf.set_xy(margin_x + left_w + gap_w, top_y + 0.5)
        pdf.set_font(font_family, "", 9.0)
        pdf.set_text_color(*muted_rgb)
        if contact_items:
            pdf.multi_cell(right_w, 4.5, "\n".join(contact_items), align="R")
        right_end = pdf.get_y()
        pdf.set_y(max(left_end, right_end) + 4.5)

    def _section_heading(title: str) -> None:
        pdf.ln(3.0)
        pdf.set_font(font_family, "B", 10.5 if is_serif else 9.8)
        pdf.set_text_color(*accent_rgb)
        pdf.cell(content_w, 5.5, _pdf_safe(title.upper()), new_x="LMARGIN", new_y="NEXT")
        if style != "minimal":
            y = pdf.get_y() + 0.4
            pdf.set_draw_color(*accent_rgb)
            pdf.set_line_width(0.35 if style == "professional" else 0.5)
            pdf.line(margin_x, y, pdf.w - margin_x, y)
            pdf.ln(2.5)
        else:
            pdf.ln(1.5)

    def _title_with_right_meta(title_txt: str, meta_txt: str, bold_size: float = 10.2) -> None:
        pdf.set_font(font_family, "B", bold_size)
        pdf.set_text_color(*body_rgb)
        if not meta_txt:
            pdf.multi_cell(content_w, 5.2, title_txt)
            return
        meta_w = min(50.0, pdf.get_string_width(meta_txt) + 5.0)
        left_col_w = content_w - meta_w
        y_start = pdf.get_y()
        pdf.multi_cell(left_col_w, 5.2, title_txt)
        y_after_left = pdf.get_y()
        pdf.set_xy(margin_x + left_col_w, y_start)
        pdf.set_font(font_family, "I" if is_serif else "", 9.2)
        pdf.set_text_color(*muted_rgb)
        pdf.cell(meta_w, 5.2, meta_txt, align="R")
        pdf.set_y(max(y_after_left, y_start + 5.2))

    # ── Summary ──────────────────────────────────────────────
    if (sections.get("summary") or "").strip():
        _section_heading("Professional Summary" if style != "minimal" else "Summary")
        pdf.set_font(font_family, "", 10.0)
        pdf.set_text_color(*body_rgb)
        pdf.multi_cell(content_w, 5.1, _pdf_safe(sections["summary"].strip()))
        pdf.ln(2.0)

    # ── Experience ───────────────────────────────────────────
    exp_blocks = sections.get("experience_blocks")
    if exp_blocks:
        _section_heading("Professional Experience" if style != "minimal" else "Experience")
        for block in exp_blocks:
            title_txt = _pdf_safe(block.get("title", ""))
            dates_txt = _pdf_safe(block.get("dates", ""))
            company_txt = _pdf_safe(block.get("company", ""))

            _title_with_right_meta(title_txt, dates_txt, bold_size=10.4)

            if company_txt:
                pdf.set_font(font_family, "I" if is_serif else "", 9.6)
                pdf.set_text_color(*(accent_rgb if style == "modern" else muted_rgb))
                pdf.multi_cell(content_w, 4.8, company_txt)

            pdf.ln(0.6)
            pdf.set_font(font_family, "", 9.8)
            pdf.set_text_color(*body_rgb)
            for bullet in block.get("bullets") or []:
                pdf.set_x(margin_x + 3.5)
                pdf.multi_cell(content_w - 3.5, 4.9, f"- {_pdf_safe(bullet)}")
                pdf.ln(0.5)
            pdf.ln(2.2)
    elif (sections.get("experience_raw") or "").strip():
        _section_heading("Experience")
        pdf.set_font(font_family, "", 9.8)
        pdf.set_text_color(*body_rgb)
        pdf.multi_cell(content_w, 5.0, _pdf_safe(sections["experience_raw"]))
        pdf.ln(2.2)

    # ── Projects ─────────────────────────────────────────────
    proj_blocks = sections.get("project_blocks")
    if proj_blocks:
        _section_heading("Projects")
        for proj in proj_blocks:
            name_txt = _pdf_safe(proj.get("name", ""))
            tech_txt = _pdf_safe(proj.get("tech", ""))
            meta_txt = _pdf_safe(proj.get("meta", ""))
            if name_txt:
                _title_with_right_meta(name_txt, meta_txt, bold_size=10.2)
            if tech_txt:
                pdf.set_font(font_family, "I" if is_serif else "", 9.4)
                pdf.set_text_color(*(accent_rgb if style == "modern" else muted_rgb))
                pdf.multi_cell(content_w, 4.6, tech_txt)
            pdf.set_font(font_family, "", 9.8)
            pdf.set_text_color(*body_rgb)
            for bullet in proj.get("bullets") or []:
                pdf.set_x(margin_x + 3.5)
                pdf.multi_cell(content_w - 3.5, 4.9, f"- {_pdf_safe(bullet)}")
                pdf.ln(0.5)
            pdf.ln(2.0)

    # ── Skills ───────────────────────────────────────────────
    skills_parsed = sections.get("skills_parsed")
    if skills_parsed:
        _section_heading("Skills")
        for row in skills_parsed:
            label = _pdf_safe(row.get("label", ""))
            value = _pdf_safe(row.get("value", ""))
            pdf.set_text_color(*body_rgb)
            if label:
                pdf.set_font(font_family, "B", 9.8)
                pdf.write(5.0, f"{label}: ")
                pdf.set_font(font_family, "", 9.8)
                pdf.write(5.0, value)
                pdf.ln(5.5)
            else:
                pdf.set_font(font_family, "", 9.8)
                pdf.multi_cell(content_w, 5.0, value)
                pdf.ln(0.8)
        pdf.ln(1.8)
    elif (sections.get("skills_raw") or "").strip():
        _section_heading("Skills")
        pdf.set_font(font_family, "", 9.8)
        pdf.set_text_color(*body_rgb)
        pdf.multi_cell(content_w, 5.0, _pdf_safe(sections["skills_raw"]))
        pdf.ln(2.0)

    # ── Education ────────────────────────────────────────────
    edu_blocks = sections.get("education_blocks")
    if edu_blocks:
        _section_heading("Education")
        for edu in edu_blocks:
            degree = _pdf_safe(edu.get("degree", ""))
            school = _pdf_safe(edu.get("school", ""))
            year = _pdf_safe(edu.get("year", ""))

            _title_with_right_meta(degree, year, bold_size=10.2)

            if school:
                pdf.set_font(font_family, "I" if is_serif else "", 9.6)
                pdf.set_text_color(*muted_rgb)
                pdf.multi_cell(content_w, 4.8, school)
            pdf.ln(1.8)
    elif (sections.get("education_raw") or "").strip():
        _section_heading("Education")
        pdf.set_font(font_family, "", 9.8)
        pdf.set_text_color(*body_rgb)
        pdf.multi_cell(content_w, 5.0, _pdf_safe(sections["education_raw"]))
        pdf.ln(1.8)

    # ── Certifications ───────────────────────────────────────
    cert_lines = sections.get("certifications_lines")
    if cert_lines:
        _section_heading("Certifications")
        pdf.set_font(font_family, "", 9.8)
        pdf.set_text_color(*body_rgb)
        for cert in cert_lines:
            cleaned = re.sub(r"^[•\-▸\*]\s*", "", cert.strip())
            if cleaned:
                pdf.set_x(margin_x + 3.0)
                pdf.multi_cell(content_w - 3.0, 4.9, f"- {_pdf_safe(cleaned)}")
                pdf.ln(0.4)

    return bytes(pdf.output())


# ── Storage Upload (Neon stored_files) ────────────────────────────────────────
def upload_pdf_bytes(pdf_bytes: bytes, storage_path: str) -> Optional[str]:
    """Store generated PDF bytes in Neon `stored_files` and return its public URL."""
    try:
        save_stored_file("resumes", storage_path, pdf_bytes, "application/pdf")
        url = f"{settings.resolved_backend_url}/api/files/resumes/{storage_path}"
        logger.info(f"   Stored PDF in Neon: {storage_path} ({len(pdf_bytes):,} bytes)")
        return url
    except Exception as e:
        logger.error(f"   ❌ Neon PDF storage failed: {e}")
        return None


# ── Main Pipeline Functions ───────────────────────────────────────────────────
def _resume_is_effectively_empty(sections: dict) -> bool:
    return not any([
        (sections.get("summary") or "").strip(),
        sections.get("experience_blocks") or (sections.get("experience_raw") or "").strip(),
        sections.get("skills_parsed") or (sections.get("skills_raw") or "").strip(),
        sections.get("education_blocks") or (sections.get("education_raw") or "").strip(),
    ])


def _mark_pdf_failed(db, user_job_id: str, error_message: str) -> None:
    try:
        db.table("user_jobs").update({
            "status": "pdf_failed",
            "pdf_error_message": error_message[:500],
        }).eq("id", user_job_id).execute()
    except Exception as e:
        logger.error(f"   Couldn't record pdf_failed status for {user_job_id} either: {e}")


async def generate_pdf_for_match(user_job_id: str) -> Optional[str]:
    """
    Full flow for one matched job:
      fetch data -> render pure-Python PDF -> store in Neon -> update DB.
    """
    db = get_db()

    match_resp = (
        db.table("user_jobs")
        .select("id, user_id, job_id, optimized_resume_text")
        .eq("id", user_job_id)
        .single()
        .execute()
    )
    if not match_resp.data:
        logger.warning(f"   ⚠️  Match {user_job_id} not found")
        return None

    match = match_resp.data
    resume_text = match.get("optimized_resume_text")
    if resume_text is None:
        logger.warning(f"   ⚠️  No resume text for match {user_job_id} — not yet selected for AI tailoring")
        return None
    if not resume_text.strip():
        _mark_pdf_failed(db, user_job_id, "AI-generated resume text was empty — nothing to render.")
        return None

    try:
        user_resp = (
            db.table("users")
            .select("name, email, preferred_locations, resume_template, linkedin_url, portfolio_url, github_url")
            .eq("id", match["user_id"])
            .single()
            .execute()
        )
    except Exception:
        user_resp = (
            db.table("users")
            .select("name, email, preferred_locations, resume_template")
            .eq("id", match["user_id"])
            .single()
            .execute()
        )
    user = user_resp.data or {}
    locations = user.get("preferred_locations") or []
    user_location = locations[0] if locations else ""

    template_name = user.get("resume_template") or "professional"
    if template_name not in {"professional", "modern", "classic", "minimal"}:
        template_name = "professional"

    job_resp = (
        db.table("jobs")
        .select("title, company")
        .eq("id", match["job_id"])
        .single()
        .execute()
    )
    job = job_resp.data or {}
    logger.info(f"   📄 Generating PDF: {job.get('title')} @ {job.get('company')}")

    short_id = user_job_id[:8]
    pdf_filename = f"resume_{short_id}.pdf"

    try:
        sections = parse_resume_sections(resume_text)
        if _resume_is_effectively_empty(sections):
            raise ValueError("AI-generated resume text had no usable content.")

        pdf_bytes = await asyncio.to_thread(
            render_resume_pdf_bytes,
            user_name=user.get("name", "Applicant"),
            user_email=user.get("email", ""),
            job_title=job.get("title", ""),
            company=job.get("company", ""),
            resume_text=resume_text,
            template_name=template_name,
            user_location=user_location,
            linkedin_url=user.get("linkedin_url") or "",
            portfolio_url=user.get("portfolio_url") or "",
            github_url=user.get("github_url") or "",
        )

        today = date.today().isoformat()
        storage_path = f"{match['user_id']}/{today}/{pdf_filename}"
        pdf_url = upload_pdf_bytes(pdf_bytes, storage_path)
        if not pdf_url:
            raise RuntimeError("PDF rendered but saving to storage failed.")

        db.table("user_jobs").update({
            "status": "pdf_ready",
            "pdf_url": pdf_url,
            "pdf_error_message": None,
        }).eq("id", user_job_id).execute()
        return pdf_url

    except Exception as e:
        logger.error(f"   ❌ PDF generation failed for match {user_job_id}: {e}")
        _mark_pdf_failed(db, user_job_id, str(e))
        return None


async def run_pdf_generator_for_user(user_id: str) -> int:
    """Generate PDFs for all resume_ready matches for a user today."""
    db = get_db()
    today = date.today().isoformat()

    matches_resp = (
        db.table("user_jobs")
        .select("id, job_id")
        .eq("user_id", user_id)
        .eq("digest_date", today)
        .not_.is_("optimized_resume_text", "null")
        .is_("pdf_url", "null")
        .neq("status", "pdf_failed")
        .execute()
    )
    matches = matches_resp.data or []
    if not matches:
        logger.info(f"   No matches awaiting PDF generation for user {user_id}")
        return 0

    logger.info(f"   Processing {len(matches)} resume(s) for PDF...")
    generated = 0
    for match in matches:
        try:
            url = await generate_pdf_for_match(match["id"])
            if url:
                logger.info(f"   ✅ PDF ready: {url[:70]}...")
                generated += 1
            else:
                logger.warning(f"   ⚠️  PDF not generated for {match['id']}")
        except Exception as e:
            logger.error(f"   ❌ Unexpected error generating PDF for match {match['id']}: {e}")
    return generated


async def generate_plain_pdf(user_id: str) -> Optional[str]:
    """Generates a PDF for the user's base, untailored resume."""
    db = get_db()
    user_resp = (
        db.table("users")
        .select("name, email, preferred_locations, resume_template, linkedin_url, portfolio_url, github_url, resume_text")
        .eq("id", user_id)
        .single()
        .execute()
    )
    user = user_resp.data or {}
    resume_text = user.get("resume_text")
    if not resume_text:
        return None

    locations = user.get("preferred_locations") or []
    user_location = locations[0] if locations else ""
    template_name = user.get("resume_template") or "professional"
    if template_name not in {"professional", "modern", "classic", "minimal"}:
        template_name = "professional"

    pdf_bytes = await asyncio.to_thread(
        render_resume_pdf_bytes,
        user_name=user.get("name", "Applicant"),
        user_email=user.get("email", ""),
        job_title="",
        company="",
        resume_text=resume_text,
        template_name=template_name,
        user_location=user_location,
        linkedin_url=user.get("linkedin_url") or "",
        portfolio_url=user.get("portfolio_url") or "",
        github_url=user.get("github_url") or "",
    )

    storage_path = f"{user_id}/plain/plain_resume.pdf"
    return upload_pdf_bytes(pdf_bytes, storage_path)
