# AI Career Copilot

> Wake up to 3 tailored jobs with AI-optimized resumes every morning.

**Author:** Gargey Patel | gargey@dctwu.com
**Status:** Active Development (v2.0)

---

## Quick Start (Local Development)

### 1. Start local PostgreSQL (`pgvector`) or connect Neon
```bash
cd docker
docker-compose up -d
# Or point DATABASE_URL in backend/.env to your free Neon PostgreSQL database
```

### 2. Run database schema
Apply [`database/neon_schema.sql`](database/neon_schema.sql) (which includes extensions, tables, indexes, `stored_files`, and the `match_jobs` SQL function):
```bash
psql "$DATABASE_URL" -f database/neon_schema.sql
```

### 3. Set up backend
```bash
cd backend
python -m venv venv && source venv/bin/activate  # Mac/Linux
pip install -r requirements.txt
cp .env.example .env   # fill in DATABASE_URL, CRON_SECRET, APP_SECRET_KEY, and API keys
```

### 4. Test the backend
```bash
cd backend

# Test Neon DB connection
python database/neon_client.py

# Test job fetching
python jobs/fetchers.py

# Test AI provider
python core/ai.py

# Run pytest suite
venv/bin/python -m pytest tests -v
```

### 5. Start API server
```bash
cd backend
uvicorn api.main:app --reload
# API docs: http://localhost:8000/docs
```

### 6. Set up frontend
```bash
cd frontend
npm install
cp .env.local.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:8000
npm run dev
# Open: http://localhost:3000
```

---

## Deploy (100% Free Tier — Vercel Hobby + Neon Free)

Everything runs inside **one Vercel project** using **Vercel Services** (`vercel.json` at repo root) + **Neon Serverless PostgreSQL**:
- **Frontend (`frontend`)**: Next.js web app served at `/`
- **Backend (`backend`)**: Python FastAPI service (`api.main:app`) serving `/api/*`, `/r/*`, and `/unsubscribe`
- **Database & Files**: Neon Serverless PostgreSQL (`pgvector` + `stored_files` `BYTEA` table)
- **PDF Generation**: Pure-Python `fpdf2` (zero headless browser or native Linux dependencies)
- **Daily Pipeline Cron**: Vercel Schedules (`*/30 * * * *` → `/api/cron/tick`, authenticated with `CRON_SECRET`)

1. Provision a free **Neon** database (via Vercel Marketplace Neon integration or neon.tech) and apply `database/neon_schema.sql`.
2. In Vercel Project Settings (at repo root, leave Root Directory blank so `vercel.json` controls both services), set `DATABASE_URL`, `CRON_SECRET`, `APP_SECRET_KEY`, `ADMIN_TOKEN`, `GEMINI_API_KEY`, etc.
3. Deploy via `vercel --prod` or git push.

---

## Documentation
- [Product Requirements](docs/PRD.md)
- [Technical Architecture](docs/TECH.md)
- [Deployment Guide](DEPLOYMENT.md)

---

## Project Structure
```
ai-career-copilot/
├── vercel.json             ← Vercel Services (frontend + backend) & Cron schedule
├── docs/                   ← PRD, TECH, guides
├── database/               ← Unified neon_schema.sql (pgvector + stored_files)
├── docker/                 ← Docker Compose (local pgvector PostgreSQL)
├── backend/
│   ├── api/                ← FastAPI routes (/api/*, /api/files/*, /api/cron/tick)
│   ├── core/               ← AI, Matcher, Optimizer, fpdf2 PDF, Email, Scheduler
│   ├── jobs/               ← Job fetchers (Adzuna, JSearch, Arbeitnow, Remotive)
│   ├── database/           ← Neon psycopg client
│   └── pipeline.py         ← Main daily runner
└── frontend/               ← Next.js app
```

---

## Cost at Scale
| Users | Est. AI Cost/Day |
|-------|-----------------|
| 10    | ₹0 (free tier) |
| 100   | ~₹3/day |
| 1000  | ~₹30/day |
| 10000 | ~₹300/day |
