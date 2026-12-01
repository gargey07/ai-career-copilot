# Deployment Guide — AI Career Copilot (Vercel Hobby + Neon Free)

> **100% Free Tier Architecture ($0/month):** Runs completely inside one **Vercel** project (using Vercel Services + Vercel Schedules) paired with **Neon Serverless PostgreSQL** (`pgvector` + `BYTEA` file storage) and pure-Python `fpdf2` PDF generation.

---

## Architecture Overview

1. **Frontend Service (`frontend/`)** — Next.js served at `/`
2. **Backend Service (`backend/`)** — Python FastAPI (`api.main:app`) served at `/api/*`, `/r/*`, and `/unsubscribe`
3. **Database & File Storage (Neon Free)** — PostgreSQL with `pgvector` for embeddings and `stored_files` (`BYTEA`) for generated & uploaded PDFs
4. **PDF Engine (`fpdf2`)** — Pure Python PDF renderer with zero native system library dependencies (`libpango` / `libcairo` / Chromium removed)
5. **Cron Schedule** — Vercel Schedule (`*/30 * * * *`) hits `/api/cron/tick` authenticated via `CRON_SECRET`; pipeline enforces per-user cooldowns internally

---

## 1. Provision Neon Database & Apply Schema

1. Install/attach **Neon** via Vercel Marketplace (`vercel install neon` or Vercel Dashboard → Storage → Create Neon Serverless Postgres) and pull env vars, **or** copy your Neon pooled `DATABASE_URL`.
2. Apply [`database/neon_schema.sql`](database/neon_schema.sql) once (idempotent):
```bash
psql "$DATABASE_URL" -f database/neon_schema.sql
```

---

## 2. Configure Vercel Project & Environment Variables

In Vercel Project Settings (**Root Directory must be blank / repo root** so [`vercel.json`](vercel.json) configures both `frontend` and `backend` services), set:

```bash
DATABASE_URL=postgresql://...          # Provided by Neon (or Vercel Neon integration)
CRON_SECRET=<64-hex random secret>     # Auto-sent by Vercel Cron as Bearer token
APP_SECRET_KEY=<64-hex random secret>  # Signing key for dashboard tokens, file tokens, and unsubscribe links
ADMIN_TOKEN=<64-hex random secret>     # Admin dashboard bearer token
GEMINI_API_KEY=...                     # Primary AI provider (and optional MISTRAL/GROQ/COHERE/GITHUB_TOKEN)
RESEND_API_KEY=...                     # Email delivery (or GMAIL_USER + GMAIL_APP_PASSWORD)
ADZUNA_APP_ID=...                      # Job fetcher
ADZUNA_APP_KEY=...
APP_ENV=production
```

Generate secrets locally with:
```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```

---

## 3. Deploy

```bash
vercel --prod
```

---

## 4. Verify Deployment

```bash
# Health check (verifies Neon connectivity)
curl https://<your-app>.vercel.app/health

# Trigger scheduler tick manually (should return 401 without secret)
curl -X POST https://<your-app>.vercel.app/api/cron/tick \
  -H "Authorization: Bearer $CRON_SECRET"
```

---

## 5. Free Tier Notes & Cold Starts

- **Vercel Hobby:** Free; Serverless Python Functions wake cleanly in ~1–2s (`WarmBackend` component pings `/health` on landing/signup).
- **Neon Free:** Scales to zero after 5 min idle and wakes on first query in ~500ms–1s; `backend/database/neon_client.py` automatically retries transient cold-wake `OperationalError`/`InterfaceError` connections.
- **Upload Limit:** Resume uploads are capped at **4 MB** (`MAX_UPLOAD_BYTES`) to stay within Vercel Serverless request payload limits (`4.5 MB`).
