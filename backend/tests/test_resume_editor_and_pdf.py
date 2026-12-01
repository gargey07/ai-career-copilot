"""Tests for upgraded fpdf2 resume layout and interactive resume edit endpoints."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from api.main import app
from core.access_token import generate_dashboard_token
from core.pdf_generator import parse_resume_sections, render_resume_pdf_bytes


SAMPLE_RESUME = """SUMMARY
Full Stack Engineer with 4 years of experience building React, Next.js, and Python FastAPI systems.

PROFESSIONAL EXPERIENCE
Senior Full Stack Engineer with Very Long Title That Should Wrap Cleanly | Acme Technologies | 2023 - Present
- Architected PostgreSQL and FastAPI microservices handling 50k daily requests.
- Reduced dashboard load latency by 45% using React Server Components.

PROJECTS
AI Career Copilot | Next.js, FastAPI, PostgreSQL | 2026
- Built ATS resume tailoring pipeline with real-time match scoring.

SKILLS
Languages: Python, TypeScript, SQL
Frameworks: FastAPI, React, Next.js

EDUCATION
B.Tech in Computer Science | IIT Bombay | 2022

CERTIFICATIONS
AWS Certified Developer Associate
"""


def test_parse_resume_sections_includes_projects_and_certifications():
    sections = parse_resume_sections(SAMPLE_RESUME)
    assert sections["summary"]
    assert sections["experience_blocks"] and len(sections["experience_blocks"]) == 1
    assert sections["project_blocks"] and sections["project_blocks"][0]["name"] == "AI Career Copilot"
    assert sections["skills_parsed"] and len(sections["skills_parsed"]) == 2
    assert sections["education_blocks"] and sections["education_blocks"][0]["degree"] == "B.Tech in Computer Science"
    assert sections["certifications_lines"] == ["AWS Certified Developer Associate"]


def test_render_resume_pdf_all_templates():
    for style in ("professional", "modern", "classic", "minimal"):
        pdf_bytes = render_resume_pdf_bytes(
            user_name="Gargey Patel",
            user_email="gargey@dctwu.com",
            job_title="Senior Full Stack Engineer",
            company="Acme",
            resume_text=SAMPLE_RESUME,
            template_name=style,
            user_location="Bengaluru, India",
            linkedin_url="https://linkedin.com/in/gargeypatel",
            github_url="https://github.com/gargeypatel",
        )
        assert pdf_bytes.startswith(b"%PDF")
        assert len(pdf_bytes) > 1500


def test_resume_editor_get_and_patch(monkeypatch):
    user_id = "11111111-1111-1111-1111-111111111111"
    match_id = "22222222-2222-2222-2222-222222222222"
    token = generate_dashboard_token(user_id)

    stored_updates = []

    class FakeQuery:
        def __init__(self, table_name):
            self.table_name = table_name
            self.op = "select"
            self.payload = None

        def select(self, *args, **kwargs):
            return self

        def eq(self, *args, **kwargs):
            return self

        def limit(self, *args, **kwargs):
            return self

        def update(self, payload):
            self.op = "update"
            self.payload = payload
            stored_updates.append((self.table_name, payload))
            return self

        def execute(self):
            if self.table_name == "user_jobs" and self.op == "select":
                return SimpleNamespace(data=[{
                    "id": match_id,
                    "user_id": user_id,
                    "optimized_resume_text": SAMPLE_RESUME,
                    "match_score": 82,
                    "pdf_url": "https://example.com/old.pdf",
                    "jobs": {
                        "title": "Full Stack Engineer",
                        "company": "Acme",
                        "description": "Looking for Python FastAPI React TypeScript PostgreSQL engineer.",
                    },
                }])
            if self.table_name == "users" and self.op == "select":
                return SimpleNamespace(data=[{
                    "id": user_id,
                    "name": "Gargey Patel",
                    "email": "gargey@dctwu.com",
                    "location": "India",
                    "target_roles": ["Full Stack Engineer"],
                    "resume_text": SAMPLE_RESUME,
                    "resume_template": "modern",
                    "linkedin_url": "",
                    "portfolio_url": "",
                    "github_url": "",
                }])
            return SimpleNamespace(data=[{"id": match_id}])

    class FakeDB:
        def table(self, name):
            return FakeQuery(name)

    monkeypatch.setattr("api.routes.users.get_db", lambda: FakeDB())
    monkeypatch.setattr(
        "core.pdf_generator.upload_pdf_bytes",
        lambda pdf_bytes, path: f"https://ai-career-copilot-taupe-five.vercel.app/api/files/resumes/{path}",
    )

    client = TestClient(app)

    get_resp = client.get(f"/api/users/{user_id}/matches/{match_id}/resume?t={token}")
    assert get_resp.status_code == 200
    data = get_resp.json()
    assert data["job_title"] == "Full Stack Engineer"
    assert "live_match_score" in data
    assert len(data["job_keywords"]) > 0

    patch_resp = client.patch(
        f"/api/users/{user_id}/matches/{match_id}/resume?t={token}",
        json={"resume_text": SAMPLE_RESUME + "\n- Added Kubernetes deployment.", "template_name": "modern"},
    )
    assert patch_resp.status_code == 200
    pdata = patch_resp.json()
    assert pdata["status"] == "ok"
    assert pdata["pdf_url"].endswith(f"/{user_id}/{match_id}.pdf")
    assert stored_updates and stored_updates[-1][0] == "user_jobs"
