-- ============================================================
-- AI Career Copilot - Neon Serverless PostgreSQL Schema
-- Run this once against your Neon database (Neon SQL Editor or psql).
-- Fully idempotent (safe to re-run).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- USERS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email                    TEXT UNIQUE NOT NULL,
  name                     TEXT,
  avatar_url               TEXT,
  google_id                TEXT UNIQUE,

  -- Contact / basic info
  phone                    TEXT,
  location                 TEXT,

  -- Job preferences
  job_category             TEXT,
  secondary_categories     TEXT[] DEFAULT '{}',
  target_roles             TEXT[] DEFAULT '{}',
  tools                    TEXT[] DEFAULT '{}',
  skills                   TEXT[] DEFAULT '{}',
  work_type                TEXT[] DEFAULT '{}',
  experience_level         TEXT DEFAULT 'mid',
  preferred_locations      TEXT[] DEFAULT '{}',
  salary_min               INTEGER,
  salary_max               INTEGER,
  remote_preference        TEXT DEFAULT 'any',
  hide_unknown_experience  BOOLEAN DEFAULT FALSE,

  -- Resume data
  summary                  TEXT,
  work_experience          JSONB DEFAULT '[]'::jsonb,
  projects                 JSONB DEFAULT '[]'::jsonb,
  education                JSONB DEFAULT '[]'::jsonb,
  resume_text              TEXT,
  resume_embedding         vector(768),
  resume_file_path         TEXT,
  resume_template          TEXT DEFAULT 'professional',
  confidence_flags         JSONB DEFAULT '{}'::jsonb,

  -- Profile links
  linkedin_url             TEXT,
  portfolio_url            TEXT,
  github_url               TEXT,

  -- Account & digest settings
  tier                     TEXT DEFAULT 'free',
  status                   TEXT DEFAULT 'active',
  is_active                BOOLEAN DEFAULT TRUE,
  is_subscribed            BOOLEAN DEFAULT TRUE,
  email_time               TIME DEFAULT '07:00:00',
  preferred_digest_time    TIME DEFAULT '07:00:00',
  timezone                 TEXT DEFAULT 'Asia/Kolkata',
  sent_job_ids             TEXT[] DEFAULT '{}',
  last_digest_sent_at      TIMESTAMPTZ,
  unsubscribed_at          TIMESTAMPTZ,
  deleted_at               TIMESTAMPTZ,

  -- Admin quota overrides
  resume_quota_override    INTEGER,
  job_count_override       INTEGER,
  override_expires_at      TIMESTAMPTZ,

  -- Email OTP authentication
  otp_code                 TEXT,
  otp_expires_at           TIMESTAMPTZ,

  created_at               TIMESTAMPTZ DEFAULT NOW(),
  updated_at               TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS users_is_active_digest_time_idx
  ON users (is_active, preferred_digest_time);

-- ============================================================
-- JOBS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS jobs (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source                     TEXT NOT NULL,
  external_id                TEXT,
  source_url                 TEXT UNIQUE NOT NULL,

  -- Core job info
  title                      TEXT NOT NULL,
  company                    TEXT,
  location                   TEXT,
  description                TEXT,
  salary_min                 INTEGER,
  salary_max                 INTEGER,
  currency                   TEXT DEFAULT 'INR',
  employment_type            TEXT,
  seniority_level            TEXT,
  required_experience_months INTEGER,
  is_remote                  BOOLEAN DEFAULT FALSE,
  search_category            TEXT,

  -- Contact / apply info
  company_email              TEXT,
  career_page_url            TEXT,
  apply_url                  TEXT,

  -- Vector embedding
  embedding                  vector(768),

  -- Timestamps
  posted_at                  TIMESTAMPTZ,
  collected_at               TIMESTAMPTZ DEFAULT NOW(),
  expires_at                 TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS jobs_embedding_idx
  ON jobs USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

CREATE INDEX IF NOT EXISTS jobs_collected_at_idx
  ON jobs (collected_at DESC);

CREATE INDEX IF NOT EXISTS jobs_search_category_idx
  ON jobs (search_category);

-- ============================================================
-- USER_JOBS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS user_jobs (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id                        UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,

  -- Matching
  match_score                   FLOAT,
  rank                          INTEGER,
  match_breakdown               JSONB,
  recruiter_eval                JSONB,

  -- AI-generated content & PDF
  optimized_resume_text         TEXT,
  cover_letter_text             TEXT,
  pdf_url                       TEXT,
  pdf_error_message             TEXT,
  error_message                 TEXT,
  cache_hit                     BOOLEAN DEFAULT FALSE,

  -- Status tracking
  status                        TEXT DEFAULT 'matched',
  applied_at                    TIMESTAMPTZ,
  application_status            TEXT,
  application_status_updated_at TIMESTAMPTZ,

  -- Click tracking
  click_count                   INTEGER DEFAULT 0,
  last_clicked_at               TIMESTAMPTZ,

  -- Feedback & user notes
  feedback                      TEXT,
  feedback_reason               TEXT,
  feedback_at                   TIMESTAMPTZ,
  job_feedback                  TEXT,
  job_feedback_reason           TEXT,
  saved_at                      TIMESTAMPTZ,
  user_notes                    TEXT,

  digest_date                   DATE DEFAULT CURRENT_DATE,
  created_at                    TIMESTAMPTZ DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE (user_id, job_id, digest_date)
);

CREATE INDEX IF NOT EXISTS user_jobs_cache_lookup_idx
  ON user_jobs (user_id, job_id, status, digest_date DESC);

-- ============================================================
-- EMAIL_LOGS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS email_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  email_address TEXT NOT NULL,
  type          TEXT NOT NULL,
  subject       TEXT,
  status        TEXT DEFAULT 'pending',
  provider      TEXT,
  error_message TEXT,
  sent_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS email_logs_one_digest_per_day
  ON email_logs (user_id, type, ((sent_at AT TIME ZONE 'utc')::date))
  WHERE status = 'sent';

-- ============================================================
-- PIPELINE_STATUS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS pipeline_status (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date          DATE DEFAULT CURRENT_DATE,
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  step_jobs_fetched BOOLEAN DEFAULT FALSE,
  step_jobs_matched BOOLEAN DEFAULT FALSE,
  step_ai_generated BOOLEAN DEFAULT FALSE,
  step_pdfs_created BOOLEAN DEFAULT FALSE,
  step_email_sent   BOOLEAN DEFAULT FALSE,
  jobs_fetched      INTEGER DEFAULT 0,
  jobs_matched      INTEGER DEFAULT 0,
  resumes_generated INTEGER DEFAULT 0,
  pdfs_generated    INTEGER DEFAULT 0,
  ai_tokens_used    INTEGER DEFAULT 0,
  duration_seconds  FLOAT,
  status            TEXT DEFAULT 'running',
  error_log         TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  completed_at      TIMESTAMPTZ
);

-- ============================================================
-- API_USAGE TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS api_usage (
  service    TEXT NOT NULL,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  count      INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (service, usage_date)
);

-- ============================================================
-- RESUME_PARSE_JOBS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS resume_parse_jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status        TEXT NOT NULL DEFAULT 'pending',
  source        TEXT NOT NULL,
  file_path     TEXT,
  result        JSONB,
  error_message TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- FUNNEL_EVENTS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS funnel_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event      TEXT NOT NULL,
  session_id TEXT,
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  meta       JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_funnel_events_event ON funnel_events(event);

-- ============================================================
-- ADMIN_AUDIT_LOG TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action         TEXT NOT NULL,
  target_user_id UUID,
  detail         JSONB DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created ON admin_audit_log(created_at DESC);

-- ============================================================
-- STORED_FILES TABLE (Replaces Supabase Storage buckets)
-- Stores both public generated resume PDFs ('resumes') and
-- private user-uploaded resume files ('resume-uploads') in Neon.
-- ============================================================
CREATE TABLE IF NOT EXISTS stored_files (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket       TEXT NOT NULL,
  path         TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  data         BYTEA NOT NULL,
  size_bytes   INTEGER NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (bucket, path)
);

CREATE INDEX IF NOT EXISTS idx_stored_files_bucket_path ON stored_files (bucket, path);

-- ============================================================
-- FUNCTIONS & TRIGGERS
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_updated_at ON users;
CREATE TRIGGER users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS user_jobs_updated_at ON user_jobs;
CREATE TRIGGER user_jobs_updated_at
  BEFORE UPDATE ON user_jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS resume_parse_jobs_updated_at ON resume_parse_jobs;
CREATE TRIGGER resume_parse_jobs_updated_at
  BEFORE UPDATE ON resume_parse_jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS stored_files_updated_at ON stored_files;
CREATE TRIGGER stored_files_updated_at
  BEFORE UPDATE ON stored_files
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- PGVECTOR MATCH FUNCTION
-- ============================================================
DROP FUNCTION IF EXISTS match_jobs(vector, int);
DROP FUNCTION IF EXISTS match_jobs(vector(768), int);
DROP FUNCTION IF EXISTS match_jobs(vector, int, float);
DROP FUNCTION IF EXISTS match_jobs(vector, int, float, text[]);
DROP FUNCTION IF EXISTS match_jobs(vector(768), int, float, text[]);

CREATE FUNCTION match_jobs(
  query_embedding   vector(768),
  match_count       int     DEFAULT 5,
  min_score         float   DEFAULT 0.3,
  exclude_job_ids   text[]  DEFAULT '{}'::text[]
)
RETURNS TABLE (
  id              uuid,
  title           text,
  company         text,
  location        text,
  description     text,
  source_url      text,
  apply_url       text,
  career_page_url text,
  is_remote       boolean,
  posted_at       timestamptz,
  match_score     float
)
LANGUAGE sql STABLE AS $$
  SELECT
    j.id,
    j.title,
    j.company,
    j.location,
    j.description,
    j.source_url,
    j.apply_url,
    j.career_page_url,
    j.is_remote,
    j.posted_at,
    ROUND(((1 - (j.embedding <=> query_embedding)) * 100)::numeric, 2)::float AS match_score
  FROM jobs j
  WHERE
    j.embedding IS NOT NULL
    AND j.collected_at > NOW() - INTERVAL '7 days'
    AND (1 - (j.embedding <=> query_embedding)) >= min_score
    AND NOT (j.id::text = ANY(exclude_job_ids))
  ORDER BY j.embedding <=> query_embedding
  LIMIT match_count;
$$;
