"use client";

import { useEffect, useState, Suspense, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import {
  Sun,
  Briefcase,
  Target,
  FileText,
  Sparkles,
  Download,
  ExternalLink,
  AlertTriangle,
  Clock,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Mail,
  MapPin,
  Moon,
  Pencil,
  Check,
  Plus,
  LayoutTemplate,
  Eye,
  type LucideIcon,
} from "lucide-react";
import { API_URL } from "@/lib/api";
import { getStoredProfile, saveStoredProfile, clearStoredProfile } from "@/lib/localProfile";
import { BrandMark } from "@/components/BrandMark";
import { AiDisclosure } from "@/components/AiDisclosure";
import { Card } from "@/components/ui/Card";
import { GlassIcon } from "@/components/ui/GlassIcon";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";

// ── Types ──────────────────────────────────────────────────────────────────────
interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  is_remote: boolean;
  source?: string; // 'adzuna' | 'jsearch' | ... | 'user_submitted' (added via AddJobPanel)
  source_url: string;
  salary_min?: number | null;
  salary_max?: number | null;
  currency?: string | null;
  // What the posting asks for — extracted at fetch/classify time. Shown so
  // nobody discovers "1–4 years required" only AFTER clicking Apply.
  required_experience_months?: number | null;
  seniority_level?: string | null;
}

// True only when the posting states an experience requirement we could read.
function experienceKnown(job: Job): boolean {
  return (job.required_experience_months != null && job.required_experience_months > 0)
    || ["entry", "mid", "senior", "lead"].includes((job.seniority_level || "").toLowerCase());
}

// Experience the job asks for, from real extracted data only. Honest
// "Experience not stated" when the posting didn't say — never a guess.
function formatExperience(job: Job): string {
  if (job.required_experience_months != null && job.required_experience_months > 0) {
    const years = job.required_experience_months / 12;
    const value = Number.isInteger(years) ? years : Math.round(years * 10) / 10;
    return `Asks for ${value}+ yr${value === 1 ? "" : "s"} experience`;
  }
  const level = (job.seniority_level || "").toLowerCase();
  if (level === "entry") return "Entry level";
  if (level === "mid") return "Mid level";
  if (level === "senior") return "Senior level";
  if (level === "lead") return "Lead level";
  return "Experience not stated";
}

// Components the matcher actually computed for this row — never decorative
// (backend/core/matcher.py _build_breakdown).
interface MatchBreakdown {
  source?: string;
  matched_terms?: string[];
  title_terms?: string[];
  similarity?: number;
}
// AI recruiter evaluation — the one stage that reads the job description
// against the resume with comprehension (backend/core/recruiter.py). Verdict
// is qualitative on purpose: no invented "interview probability" numbers.
interface RecruiterEval {
  verdict?: string; // apply | stretch | skip
  fit_score?: number | null;
  strengths?: string[];
  missing?: string[];
  risks?: string[];
  // "Improve before applying" — concrete qualitative actions only, never
  // invented numbers ("+13% interview chance" is exactly what we refuse).
  suggestions?: string[];
  reason?: string;
}
interface UserJob {
  id: string;
  match_score: number;
  pdf_url: string | null;
  digest_date: string;
  status: string;
  applied_at?: string | null;
  jobs: Job;
  feedback?: string | null;
  feedback_reason?: string | null;
  job_feedback?: string | null;
  // Whether a resume was ever queued for this match at all — distinguishes
  // "not selected for AI tailoring" (normal — only top matches get one)
  // from "generation failed" (TICKET-020). See backend/api/routes/users.py.
  has_optimized_resume?: boolean;
  has_cover_letter?: boolean;
  // User-asserted application progress (applied/interviewing/offer/rejected).
  application_status?: string | null;
  match_breakdown?: MatchBreakdown | null;
  recruiter_eval?: RecruiterEval | null;
  // Fit Check round: "Save for later" shortlist + the user's own notes.
  saved_at?: string | null;
  user_notes?: string | null;
}

// Salary display — only ever real source-API numbers; most boards don't
// publish one, and we say so instead of inventing a range.
function formatSalary(job: Job): string | null {
  const symbol = job.currency === "INR" ? "₹" : job.currency === "USD" ? "$" : job.currency === "GBP" ? "£" : job.currency === "EUR" ? "€" : job.currency ? `${job.currency} ` : "";
  const fmt = (n: number) => (n >= 100000 ? `${Math.round(n / 1000)}k` : `${n}`);
  if (job.salary_min && job.salary_max) return `${symbol}${fmt(job.salary_min)}–${symbol}${fmt(job.salary_max)}`;
  if (job.salary_min) return `From ${symbol}${fmt(job.salary_min)}`;
  if (job.salary_max) return `Up to ${symbol}${fmt(job.salary_max)}`;
  return null;
}

// The signed dashboard token IS the user's key — backend endpoints reject
// bare user_ids (backend/core/access_token.py). Format: "{user_id}.{sig}".
function userIdFromToken(token: string): string | null {
  const i = token.lastIndexOf(".");
  return i > 0 ? token.slice(0, i) : null;
}

// Job-relevance reasons — "this JOB isn't for me" (feeds matching
// penalties), distinct from the resume-quality chips below.
const JOB_FEEDBACK_REASONS: { value: string; label: string }[] = [
  { value: "wrong_role", label: "Wrong kind of role" },
  { value: "too_senior", label: "Too senior" },
  { value: "too_junior", label: "Too junior" },
  { value: "wrong_location", label: "Wrong location" },
  { value: "company", label: "Not this company" },
];
interface User {
  id: string;
  name: string;
  email: string;
  target_roles: string[];
  profile_strength?: number;
  preferred_digest_time?: string | null;
  hide_unknown_experience?: boolean;
}

// TICKET-008: optional reason chips on a thumbs-down — never required,
// never blocks the click.
const FEEDBACK_REASONS: { value: string; label: string }[] = [
  { value: "too_generic", label: "Too generic" },
  { value: "missing_skills", label: "Missing skills" },
  { value: "wrong_project_highlighted", label: "Wrong project highlighted" },
  { value: "experience_not_prioritized", label: "Experience not prioritized" },
  { value: "formatting_issue", label: "Formatting issue" },
  { value: "other", label: "Other" },
];

// Stored match scores exist in two scales: 0–1 (original matcher) and 0–100
// (the replaced match_jobs SQL function returns percentages directly). Treat
// anything > 1 as already-a-percentage — without this, 79.3 renders as 7930%.
export function normalizeScorePct(score: number): number {
  const pct = score <= 1 ? score * 100 : score;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

// ── Score badge (CSS dot, no emoji) ─────────────────────────────────────────────
function ScoreBadge({ score }: { score: number }) {
  const pct = normalizeScorePct(score);
  const cls = pct >= 85 ? "badge-green" : pct >= 70 ? "badge-yellow" : "badge-orange";
  const dot = pct >= 85 ? "#0F9D8C" : pct >= 70 ? "#F59E0B" : "#F97316";
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${cls}`}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: dot }} />
      {pct}% Match
    </span>
  );
}

// ── Stat card ────────────────────────────────────────────────────────────────────
function StatCard({
  icon: Icon,
  label,
  value,
  onClick,
  active,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  onClick?: () => void;
  active?: boolean;
  hint?: string;
}) {
  const body = (
    <Card
      className={`p-5 h-full ${onClick ? "transition-shadow hover:shadow-md" : ""}`}
      style={active ? { borderColor: "var(--primary)", boxShadow: "0 0 0 1px var(--primary)" } : undefined}
    >
      <div className="flex items-center gap-2.5 mb-2.5">
        <GlassIcon icon={Icon} tone="amber" size="sm" />
        <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{label}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-2xl font-extrabold" style={{ color: "var(--text)" }}>{value}</div>
        {onClick && (
          <span className="text-xs font-medium" style={{ color: "var(--primary)" }}>
            {active ? "Clear" : hint || "View"}
          </span>
        )}
      </div>
    </Card>
  );
  if (!onClick) return body;
  return (
    <button type="button" onClick={onClick} className="text-left w-full cursor-pointer" aria-pressed={active}>
      {body}
    </button>
  );
}

// ── Resume feedback widget (thumbs up/down + reason chips) ─────────────────────
function ResumeFeedback({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [feedback, setFeedback] = useState<string | null>(match.feedback || null);
  const [pickingReason, setPickingReason] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (value: "up" | "down", reason = "") => {
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/feedback?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback: value, reason }),
      });
      if (res.ok) {
        setFeedback(value);
        setPickingReason(false);
      }
    } catch {
      // best-effort — leave the buttons active so they can retry
    } finally {
      setSubmitting(false);
    }
  };

  if (feedback) {
    return (
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>
        Thanks for the feedback{feedback === "down" ? " — we'll use it to improve" : ""}.
      </p>
    );
  }

  if (pickingReason) {
    return (
      <div className="space-y-2">
        <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>What was off?</p>
        <div className="flex flex-wrap gap-2">
          {FEEDBACK_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              disabled={submitting}
              onClick={() => submit("down", r.value)}
              className="px-2.5 py-1 rounded-full text-xs border transition hover:border-[var(--primary)] hover:text-[var(--text)]"
              style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
            >
              {r.label}
            </button>
          ))}
          <button
            type="button"
            disabled={submitting}
            onClick={() => submit("down")}
            className="px-2.5 py-1 text-xs hover:underline"
            style={{ color: "var(--text-muted)" }}
          >
            Skip
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>Was this resume useful?</span>
      <button
        type="button"
        disabled={submitting}
        onClick={() => submit("up")}
        aria-label="This resume was good"
        className="p-1.5 rounded-md transition hover:bg-[var(--surface-muted)]"
      >
        <ThumbsUp size={15} strokeWidth={1.75} style={{ color: "var(--text-muted)" }} />
      </button>
      <button
        type="button"
        disabled={submitting}
        onClick={() => setPickingReason(true)}
        aria-label="This resume needs improvement"
        className="p-1.5 rounded-md transition hover:bg-[var(--surface-muted)]"
      >
        <ThumbsDown size={15} strokeWidth={1.75} style={{ color: "var(--text-muted)" }} />
      </button>
    </div>
  );
}

// PDF generation runs in the background — after kicking one off, the page
// refetches itself once the render has had time to finish, instead of
// telling the user to refresh manually and leaving a stuck-looking label.
const REFRESH_EVENT = "acc:refresh-dashboard";
const PDF_REFRESH_DELAY_MS = 50_000;

function useDelayedDashboardRefresh(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => window.dispatchEvent(new Event(REFRESH_EVENT)), PDF_REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active]);
}

// ── Retry button for a failed/stuck PDF (TICKET-020) ────────────────────────────
// Never leave a permanent "Resume generating…" with no way out.
function RetryPdfButton({ userId, token, matchId }: { userId: string; token: string; matchId: string }) {
  const [state, setState] = useState<"idle" | "retrying" | "started">("idle");
  useDelayedDashboardRefresh(state === "started");

  const retry = async () => {
    setState("retrying");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${matchId}/retry-pdf?t=${encodeURIComponent(token)}`, { credentials: "include", method: "POST" });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.status === "done") {
          window.location.reload();
          return;
        }
        setState("started");
      } else {
        setState("idle");
      }
    } catch {
      setState("idle");
    }
  };

  if (state === "started") {
    return (
      <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
        <Clock size={16} strokeWidth={1.75} />
        Retrying — this page refreshes itself in about a minute
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={retry}
      disabled={state === "retrying"}
      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)] disabled:opacity-60"
      style={{ border: "1px solid var(--coral)", color: "var(--coral)" }}
    >
      <RefreshCw size={16} strokeWidth={1.75} className={state === "retrying" ? "animate-spin" : ""} />
      {state === "retrying" ? "Retrying…" : "Resume failed — Retry"}
    </button>
  );
}

// ── "I applied" toggle — user-asserted, the honest Applications metric ─────────
function AppliedButton({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [applied, setApplied] = useState(match.status === "applied");
  const [saving, setSaving] = useState(false);

  const toggle = async () => {
    const next = !applied;
    setSaving(true);
    setApplied(next); // optimistic
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/applied?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applied: next }),
      });
      if (!res.ok) setApplied(!next); // roll back
    } catch {
      setApplied(!next);
    } finally {
      setSaving(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={saving}
      aria-pressed={applied}
      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition disabled:opacity-60"
      style={
        applied
          ? { background: "#ECFDF5", border: "1px solid #A7F3D0", color: "#0F9D8C" }
          : { border: "1px solid var(--border)", color: "var(--text-muted)" }
      }
      title={applied ? "Tap to undo" : "Mark that you applied to this job"}
    >
      {applied ? "Applied ✓" : "I applied"}
    </button>
  );
}

// ── On-demand "Generate Tailored Resume" — for matches the pipeline's
// top-N auto-generation didn't cover. Quota-gated server-side.
function GenerateResumeButton({ userId, token, matchId }: { userId: string; token: string; matchId: string }) {
  const [state, setState] = useState<"idle" | "requesting" | "started" | "capped">("idle");
  useDelayedDashboardRefresh(state === "started");

  const generate = async () => {
    setState("requesting");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${matchId}/generate-resume?t=${encodeURIComponent(token)}`, { credentials: "include", method: "POST" });
      if (res.status === 429) {
        setState("capped");
      } else if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.status === "done" || data?.status === "already_generated") {
          window.location.reload();
          return;
        }
        setState("started");
      } else {
        setState("idle");
      }
    } catch {
      setState("idle");
    }
  };

  if (state === "capped") {
    return (
      <span className="inline-flex items-center px-4 py-2.5 rounded-md text-sm" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
        Daily resume allowance used — more tomorrow
      </span>
    );
  }
  if (state === "started") {
    return (
      <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
        <Clock size={16} strokeWidth={1.75} />
        Generating — this page refreshes itself in about a minute
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={generate}
      disabled={state === "requesting"}
      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)] disabled:opacity-60"
      style={{ border: "1px solid var(--primary)", color: "var(--primary)" }}
    >
      <FileText size={16} strokeWidth={1.75} />
      {state === "requesting" ? "Starting…" : "Generate Tailored Resume"}
    </button>
  );
}

// ── On-demand cover letter — never automatic, shown in a copyable modal ────────
function CoverLetterButton({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [open, setOpen] = useState(false);
  const [letter, setLetter] = useState<string | null>(null);
  // What the server currently has — edits are persisted when they differ.
  const [serverLetter, setServerLetter] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "capped" | "error">("idle");
  const [copied, setCopied] = useState(false);

  const fetchLetter = async (regenerate: boolean) => {
    setState("loading");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/generate-cover-letter?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerate }),
      });
      if (res.status === 429) {
        setState("capped");
        return;
      }
      if (!res.ok) {
        setState("error");
        return;
      }
      const data = await res.json();
      setLetter(data.cover_letter);
      setServerLetter(data.cover_letter);
      setState("idle");
    } catch {
      setState("error");
    }
  };

  // Persist edits — no one sends 100% AI-written text, and losing tweaks on
  // every close forced users to redo them. Best-effort: a failed save keeps
  // the text in the box, so nothing is lost mid-session.
  const persistEdits = async () => {
    if (!letter || letter === serverLetter || !letter.trim()) return;
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/cover-letter?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: letter }),
      });
      if (res.ok) setServerLetter(letter);
    } catch { /* keep local text; next copy/close retries */ }
  };

  const openModal = () => {
    setOpen(true);
    if (!letter) fetchLetter(false);
  };

  const close = () => {
    persistEdits();
    setOpen(false);
  };

  const copy = async () => {
    if (!letter) return;
    persistEdits();
    try {
      await navigator.clipboard.writeText(letter);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable — user can select manually */ }
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)]"
        style={{ border: "1px solid var(--border)", color: "var(--text)" }}
      >
        <Mail size={16} strokeWidth={1.75} />
        {match.has_cover_letter ? "View Cover Letter" : "Cover Letter"}
      </button>
      {open && (
        <ModalPortal>
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(15,47,58,0.45)" }}
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label="Cover letter"
        >
          <div
            className="w-full max-w-xl rounded-lg p-6 max-h-[85vh] flex flex-col"
            style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold" style={{ color: "var(--text)" }}>
                Cover letter — {match.jobs.title} at {match.jobs.company}
              </h3>
              <button type="button" onClick={close} className="text-sm hover:underline" style={{ color: "var(--text-muted)" }}>
                Close
              </button>
            </div>
            {state === "loading" ? (
              <p className="text-sm py-8 text-center" style={{ color: "var(--text-muted)" }}>Writing your cover letter — usually 5–15 seconds…</p>
            ) : state === "capped" ? (
              <p className="text-sm py-8 text-center" style={{ color: "var(--text-muted)" }}>You&apos;ve used today&apos;s cover-letter allowance — more unlock tomorrow.</p>
            ) : state === "error" ? (
              <p className="text-sm py-8 text-center" style={{ color: "var(--coral)" }}>Couldn&apos;t generate the letter right now — close this and try again in a minute.</p>
            ) : letter ? (
              <>
                <textarea
                  value={letter}
                  onChange={(e) => setLetter(e.target.value)}
                  className="w-full flex-1 min-h-[260px] rounded-md p-3 text-sm leading-relaxed outline-none resize-y"
                  style={{ border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)" }}
                />
                <div className="flex items-center justify-between mt-3">
                  <button
                    type="button"
                    onClick={() => fetchLetter(true)}
                    className="text-xs hover:underline"
                    style={{ color: "var(--text-muted)" }}
                    title="Uses one of today's cover-letter generations"
                  >
                    Regenerate
                  </button>
                  <button
                    type="button"
                    onClick={copy}
                    className="px-4 py-2 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
                    style={{ background: "var(--primary)" }}
                  >
                    {copied ? "Copied" : "Copy to clipboard"}
                  </button>
                </div>
                <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
                  AI-drafted from your real resume — edit it right here to make it yours; your changes are saved automatically.
                </p>
              </>
            ) : null}
          </div>
        </div>
        </ModalPortal>
      )}
    </>
  );
}

// ── Application progress — user-asserted, appears once "I applied" is on ───────
const APPLICATION_STATUSES: { value: string; label: string }[] = [
  { value: "applied", label: "Applied" },
  { value: "interviewing", label: "Interviewing" },
  { value: "offer", label: "Got an offer" },
  { value: "rejected", label: "Rejected" },
];

function ApplicationStatusSelect({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [status, setStatus] = useState(match.application_status || "applied");
  const [saving, setSaving] = useState(false);

  const save = async (next: string) => {
    const prev = status;
    setStatus(next);
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/application-status?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) setStatus(prev);
    } catch {
      setStatus(prev);
    } finally {
      setSaving(false);
    }
  };

  return (
    <label className="inline-flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
      Status
      <select
        value={status}
        disabled={saving}
        onChange={(e) => save(e.target.value)}
        className="px-2 py-1.5 rounded-md text-xs outline-none disabled:opacity-60"
        style={{ border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}
        aria-label="Application status"
      >
        {APPLICATION_STATUSES.map((s) => (
          <option key={s.value} value={s.value}>{s.label}</option>
        ))}
      </select>
    </label>
  );
}

// ── "Not relevant" — job-fit feedback that feeds matching penalties ────────────
function NotRelevant({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [state, setState] = useState<"idle" | "picking" | "done">(
    match.job_feedback === "not_relevant" ? "done" : "idle"
  );
  const [submitting, setSubmitting] = useState(false);

  const submit = async (reason: string) => {
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/job-feedback?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) setState("done");
    } catch {
      // stay in picking state so they can retry
    } finally {
      setSubmitting(false);
    }
  };

  if (state === "done") {
    return (
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>
        Noted — we&apos;ll avoid jobs like this for you.
      </p>
    );
  }

  if (state === "picking") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Why not?</span>
        {JOB_FEEDBACK_REASONS.map((r) => (
          <button
            key={r.value}
            type="button"
            disabled={submitting}
            onClick={() => submit(r.value)}
            className="px-2.5 py-1 rounded-full text-xs border transition hover:border-[var(--primary)] hover:text-[var(--text)]"
            style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
          >
            {r.label}
          </button>
        ))}
        <button
          type="button"
          disabled={submitting}
          onClick={() => submit("")}
          className="px-2.5 py-1 text-xs hover:underline"
          style={{ color: "var(--text-muted)" }}
        >
          Skip
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setState("picking")}
      className="text-xs hover:underline"
      style={{ color: "var(--text-muted)" }}
    >
      Not relevant?
    </button>
  );
}

// ── "Why this matched" — real computed components only ─────────────────────────
function WhyThisMatched({ breakdown }: { breakdown: MatchBreakdown }) {
  const [open, setOpen] = useState(false);
  const terms = breakdown.matched_terms || [];
  const titleTerms = new Set(breakdown.title_terms || []);
  if (!terms.length && breakdown.similarity == null) return null;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="text-xs hover:underline"
        style={{ color: "var(--text-muted)" }}
        aria-expanded={open}
      >
        {open ? "Hide" : "Why this matched"}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {terms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs" style={{ color: "var(--text-muted)" }}>From your profile:</span>
              {terms.map((t) => (
                <span
                  key={t}
                  className="px-2 py-0.5 rounded-full text-xs"
                  style={
                    titleTerms.has(t)
                      ? { background: "#FEF3C7", color: "#B45309", border: "1px solid #FDE68A" }
                      : { background: "var(--surface-muted)", color: "var(--text-muted)", border: "1px solid var(--border)" }
                  }
                  title={titleTerms.has(t) ? "Also appears in the job title" : "Appears in the job description"}
                >
                  {t}
                </span>
              ))}
            </div>
          )}
          {breakdown.source === "vector" && (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Ranked by overall similarity between your resume and this posting
              {breakdown.similarity != null && ` (${Math.round(breakdown.similarity * 100)}%)`}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── AI recruiter's take — verdict + written reasoning + gap analysis ──────────
// Qualitative only (Apply / Stretch / Not recommended): never a fabricated
// "interview probability" percentage (docs/PRODUCT_STRATEGY_BETA.md, Trust).
const VERDICT_STYLES: Record<string, { label: string; bg: string; color: string; border: string }> = {
  apply: { label: "Recruiter's take: Apply", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  stretch: { label: "Recruiter's take: Worth a shot", bg: "#FEF3C7", color: "#B45309", border: "#FDE68A" },
  skip: { label: "Recruiter's take: Not recommended", bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" },
};

function RecruiterInsight({ evaluation }: { evaluation: RecruiterEval }) {
  const style = VERDICT_STYLES[(evaluation.verdict || "").toLowerCase()];
  if (!style) return null;
  const strengths = evaluation.strengths || [];
  // Missing skills and risks answer the same user question ("what's the
  // gap?") — one list keeps the card compact.
  const gaps = [...(evaluation.missing || []), ...(evaluation.risks || [])];
  return (
    <div className="space-y-2 rounded-md p-3" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)" }}>
      <span
        className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold"
        style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}
      >
        {style.label}
      </span>
      {evaluation.reason && (
        <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
          {evaluation.reason}
        </p>
      )}
      {strengths.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {strengths.map((s, i) => (
            <span key={`s-${i}`} className="px-2 py-0.5 rounded-full text-xs" style={{ background: "#DCFCE7", color: "#15803D", border: "1px solid #BBF7D0" }}>
              ✓ {s}
            </span>
          ))}
        </div>
      )}
      {gaps.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {gaps.map((s, i) => (
            <span key={`g-${i}`} className="px-2 py-0.5 rounded-full text-xs" style={{ background: "var(--surface)", color: "var(--text-muted)", border: "1px solid var(--border)" }}>
              ✗ {s}
            </span>
          ))}
        </div>
      )}
      {(evaluation.suggestions || []).length > 0 && (
        <div className="pt-1">
          <p className="text-xs font-semibold mb-1" style={{ color: "var(--text)" }}>
            Improve before applying
          </p>
          <ul className="space-y-0.5">
            {(evaluation.suggestions || []).map((s, i) => (
              <li key={`i-${i}`} className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                → {s}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── "Should I apply?" — on-demand recruiter analysis for matches the
// pipeline didn't evaluate (it only evaluates the top few it generates
// resumes for). One AI call, quota-gated server-side.
function AnalyzeButton({ userId, token, matchId, onResult }: {
  userId: string; token: string; matchId: string; onResult: (e: RecruiterEval) => void;
}) {
  const [state, setState] = useState<"idle" | "loading" | "capped" | "error">("idle");

  const analyze = async () => {
    setState("loading");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${matchId}/analyze?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.status === 429) { setState("capped"); return; }
      if (!res.ok) { setState("error"); return; }
      const data = await res.json();
      if (data.recruiter_eval) onResult(data.recruiter_eval);
      else setState("error");
    } catch {
      setState("error");
    }
  };

  if (state === "capped") {
    return (
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>
        Daily Fit Check allowance used — more tomorrow
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={analyze}
      disabled={state === "loading"}
      className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline disabled:opacity-60"
      style={{ color: "var(--primary)" }}
      title="An AI recruiter reads this job against your resume and tells you whether it's worth applying"
    >
      <Sparkles size={13} strokeWidth={2} />
      {state === "loading" ? "Running Fit Check…" : state === "error" ? "Couldn't run it — try again" : "Run Fit Check"}
    </button>
  );
}

// ── Save for later — shortlist toggle, same user-asserted pattern as Applied ──
function SaveButton({ userId, token, match, compact }: { userId: string; token: string; match: UserJob; compact?: boolean }) {
  const [saved, setSaved] = useState(!!match.saved_at);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    const next = !saved;
    setSaved(next); // optimistic — revert on failure
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/save?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saved: next }),
      });
      if (!res.ok) setSaved(!next);
    } catch {
      setSaved(!next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      className={compact
        ? "text-xs font-medium hover:underline disabled:opacity-60"
        : "inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)] disabled:opacity-60"}
      style={saved
        ? { ...(compact ? {} : { border: "1px solid var(--primary)" }), color: "var(--primary)" }
        : { ...(compact ? {} : { border: "1px solid var(--border)" }), color: "var(--text-muted)" }}
      title={saved ? "Remove from your saved list" : "Save this job to decide later"}
    >
      {saved ? "Saved ✓" : "Save for later"}
    </button>
  );
}

// ── Decision notes — the user's own memory on a job, context no AI has ────────
function NotesEditor({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [text, setText] = useState(match.user_notes || "");
  const [savedText, setSavedText] = useState(match.user_notes || "");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const save = async () => {
    if (text.trim() === savedText.trim()) return;
    setState("saving");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/notes?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        setSavedText(text);
        setState("saved");
        setTimeout(() => setState("idle"), 2000);
      } else {
        setState("error");
      }
    } catch {
      setState("error");
    }
  };

  return (
    <div>
      <label className="text-xs font-semibold" style={{ color: "var(--text)" }}>Your notes</label>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        placeholder="Anything worth remembering — 'recruiter messaged me', 'referral from a friend', 'follow up Friday'…"
        rows={2}
        maxLength={2000}
        className="w-full mt-1 px-3 py-2 rounded-md text-sm outline-none resize-y"
        style={{ background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text)" }}
      />
      <p className="text-xs mt-0.5" style={{ color: state === "error" ? "var(--coral)" : "var(--text-muted)" }}>
        {state === "saving" ? "Saving…" : state === "saved" ? "Saved ✓" : state === "error" ? "Couldn't save — edit again to retry" : "Only you see this."}
      </p>
    </div>
  );
}

// ── Modal portal ──────────────────────────────────────────────────────────────
// Modals must render on document.body, NOT inside their job card: the cards'
// fade-in animation retains a CSS transform (animation-fill-mode: both), and a
// transformed ancestor becomes the containing block for position:fixed — which
// pinned the Fit Check overlay INSIDE its card, behind later cards, unscrollable
// (live bug report with screenshot). A portal escapes any ancestor's transform/
// overflow/stacking context for good.
function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null; // SSR safety
  return createPortal(children, document.body);
}

// ── Rebuild an existing tailored resume from the user's UPDATED profile ───────
// The improve-then-rebuild loop: Fit Check flags gaps → user adds the skill/
// project to their profile → this rebuilds the already-generated resume from
// the new profile (a fresh AI call, counted against the daily allowance).
function RegenerateResumeButton({ userId, token, matchId }: { userId: string; token: string; matchId: string }) {
  const [state, setState] = useState<"idle" | "requesting" | "started" | "capped">("idle");
  useDelayedDashboardRefresh(state === "started");

  const regenerate = async () => {
    setState("requesting");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${matchId}/generate-resume?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerate: true }),
      });
      if (res.status === 429) setState("capped");
      else setState(res.ok ? "started" : "idle");
    } catch {
      setState("idle");
    }
  };

  if (state === "capped") {
    return <span className="text-xs" style={{ color: "var(--text-muted)" }}>Daily resume allowance used — rebuild unlocks tomorrow</span>;
  }
  if (state === "started") {
    return <span className="text-xs" style={{ color: "var(--text-muted)" }}>Rebuilding from your updated profile — this page refreshes itself in about a minute</span>;
  }
  return (
    <button
      type="button"
      onClick={regenerate}
      disabled={state === "requesting"}
      className="text-xs font-medium hover:underline disabled:opacity-60"
      style={{ color: "var(--primary)" }}
      title="Uses one of today's resume generations"
    >
      {state === "requesting" ? "Starting…" : "Improved your profile? Rebuild this resume"}
    </button>
  );
}

// ── Fit Check modal — the Decision Center: one job, one screen, one decision ──
function FitCheckModal({ userId, token, match, evaluation, onClose, onEvalChange }: {
  userId: string; token: string; match: UserJob; evaluation: RecruiterEval; onClose: () => void;
  onEvalChange: (e: RecruiterEval) => void;
}) {
  const job = match.jobs;
  const salary = formatSalary(job);
  const hasApply = job.source_url && !job.source_url.includes("example.com") && /^https?:\/\//i.test(job.source_url);
  const [skipped, setSkipped] = useState(match.job_feedback === "not_relevant");
  const [rerunState, setRerunState] = useState<"idle" | "loading" | "capped" | "error">("idle");

  // Fresh verdict against the user's CURRENT profile — the improve loop's
  // other half: after adding the skills this Fit Check flagged, the old
  // verdict is stale. Uses one analysis from the daily allowance.
  const rerun = async () => {
    setRerunState("loading");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/analyze?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerate: true }),
      });
      if (res.status === 429) { setRerunState("capped"); return; }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.recruiter_eval) {
        onEvalChange(data.recruiter_eval);
        setRerunState("idle");
      } else {
        setRerunState("error");
      }
    } catch {
      setRerunState("error");
    }
  };

  const skip = async () => {
    try {
      await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/job-feedback?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "" }),
      });
      setSkipped(true);
    } finally {
      onClose();
    }
  };

  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(15,47,58,0.45)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Fit Check — ${job.title} at ${job.company}`}
    >
      <div
        className="w-full max-w-xl rounded-lg p-6 max-h-[88vh] overflow-y-auto space-y-4"
        style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--primary)" }}>Fit Check</p>
            <h3 className="text-lg font-bold mt-0.5" style={{ color: "var(--text)" }}>{job.title}</h3>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {job.company}
              {job.location && ` · ${job.location}`}
              {job.is_remote && " · Remote"}
            </p>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
              {salary ?? "Salary not disclosed"}
              {formatExperience(job) && ` · ${formatExperience(job)}`}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-sm hover:underline shrink-0" style={{ color: "var(--text-muted)" }}>
            Close
          </button>
        </div>

        <RecruiterInsight evaluation={evaluation} />

        {/* The improve loop: profile updated since this analysis → refresh
            the verdict and/or the already-built resume from the new profile. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {rerunState === "capped" ? (
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>Daily Fit Check allowance used — re-run unlocks tomorrow</span>
          ) : (
            <button
              type="button"
              onClick={rerun}
              disabled={rerunState === "loading"}
              className="text-xs font-medium hover:underline disabled:opacity-60"
              style={{ color: "var(--primary)" }}
              title="Uses one of today's Fit Check analyses"
            >
              {rerunState === "loading" ? "Re-running Fit Check…" : rerunState === "error" ? "Couldn't re-run — try again" : "Improved your profile? Re-run Fit Check"}
            </button>
          )}
          {match.has_optimized_resume && (
            <RegenerateResumeButton userId={userId} token={token} matchId={match.id} />
          )}
        </div>

        <NotesEditor userId={userId} token={token} match={match} />

        <div className="flex flex-wrap gap-3 pt-1">
          {match.pdf_url ? (
            <a
              href={match.pdf_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
              style={{ background: "var(--primary)" }}
            >
              <GlassIcon icon={Download} tone="slate" size="sm" />
              View Tailored Resume
            </a>
          ) : (
            <GenerateResumeButton userId={userId} token={token} matchId={match.id} />
          )}
          <CoverLetterButton userId={userId} token={token} match={match} />
        <EditResumeButton userId={userId} token={token} match={match} />
          <EditResumeButton userId={userId} token={token} match={match} />
          {hasApply && (
            <a
              href={`${API_URL}/r/${match.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)]"
              style={{ border: "1px solid var(--border)", color: "var(--text)" }}
            >
              <ExternalLink size={16} strokeWidth={1.75} />
              Apply Now
            </a>
          )}
          <SaveButton userId={userId} token={token} match={match} />
          <AppliedButton userId={userId} token={token} match={match} />
        </div>

        {!skipped && (
          <button type="button" onClick={skip} className="text-xs hover:underline" style={{ color: "var(--text-muted)" }}>
            Skip this job — don&apos;t show me jobs like it
          </button>
        )}
      </div>
    </div>
    </ModalPortal>
  );
}

// ── Skill Gap Insights — aggregate what the Fit Checks keep flagging ──────────
// Pure aggregation of stored eval data: real counts, zero AI calls, and no
// projected "+X% if you fix this" (that number would be invented).
function SkillGapInsights({ jobs, token }: { jobs: UserJob[]; token: string }) {
  const evals = jobs.filter((j) => j.recruiter_eval?.verdict);
  if (evals.length < 3) return null; // below this the counts are noise

  const counts = new Map<string, { label: string; count: number }>();
  for (const j of evals) {
    // One vote per skill per job, even if it appears in missing AND risks.
    const seen = new Set<string>();
    for (const raw of j.recruiter_eval!.missing || []) {
      const label = raw.trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { label, count: 1 });
    }
  }
  const top = Array.from(counts.values())
    .filter((e) => e.count >= 2) // one-off mentions aren't a pattern
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  if (top.length === 0) return null;

  return (
    <Card className="p-5 mb-6 animate-fade-in">
      <div className="flex items-center gap-2 mb-1">
        <Target size={18} strokeWidth={1.75} style={{ color: "var(--primary)" }} />
        <h2 className="text-base font-bold" style={{ color: "var(--text)" }}>Skill gaps across your Fit Checks</h2>
      </div>
      <p className="text-sm mb-3" style={{ color: "var(--text-muted)" }}>
        What the AI recruiter kept flagging across {evals.length} analyzed jobs — closing the top one strengthens most of your applications.
      </p>
      <div className="space-y-2">
        {top.map((e) => (
          <div key={e.label} className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium" style={{ color: "var(--text)" }}>{e.label}</span>
            <span className="text-xs shrink-0" style={{ color: "var(--text-muted)" }}>
              flagged in {e.count} of {evals.length}
            </span>
          </div>
        ))}
      </div>
      <a
        href={`/profile?t=${encodeURIComponent(token)}`}
        className="inline-block mt-3 text-sm font-medium hover:underline"
        style={{ color: "var(--primary)" }}
      >
        Already have one of these? Add it to your profile →
      </a>
    </Card>
  );
}

// ── Job card ─────────────────────────────────────────────────────────────────────
function JobCard({ match, index, userId, token }: { match: UserJob; index: number; userId: string; token: string }) {
  const job = match.jobs;
  // A user-submitted job's source_url may be a synthetic "user-submitted:…"
  // placeholder (text/screenshot intake) — that's not a working apply link.
  const hasApply = job.source_url && !job.source_url.includes("example.com") && /^https?:\/\//i.test(job.source_url);
  const salary = formatSalary(job);
  // On-demand analysis lands here without a full dashboard refetch.
  const [evaluation, setEvaluation] = useState<RecruiterEval | null>(match.recruiter_eval || null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const verdictStyle = evaluation ? VERDICT_STYLES[(evaluation.verdict || "").toLowerCase()] : undefined;

  // A resume was queued (has_optimized_resume) but never got a pdf_url:
  // either it's still in the narrow "generating" window (status still
  // 'resume_ready'), or it's stuck/failed (status moved on — e.g.
  // 'pdf_failed', or even 'emailed' if the digest went out before a stuck
  // legacy row got fixed). Treat anything past 'resume_ready' as
  // retry-eligible rather than enumerating every failure status.
  const pdfNeverResolved = !!match.has_optimized_resume && !match.pdf_url;
  const pdfInProgress = pdfNeverResolved && match.status === "resume_ready";
  const pdfStuckOrFailed = pdfNeverResolved && !pdfInProgress;

  return (
    <Card className="p-6 space-y-4 animate-fade-in transition hover:shadow-e2" style={{ animationDelay: `${index * 60}ms` }}>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-lg font-bold" style={{ color: "var(--text)" }}>{job.title}</h3>
          <p className="text-sm mt-0.5" style={{ color: "var(--text-muted)" }}>
            {job.company}
            {job.location && ` · ${job.location}`}
            {job.is_remote && (
              <span className="ml-2 px-2 py-0.5 rounded-full text-xs" style={{ background: "#FEF3C7", color: "#B45309", border: "1px solid #FDE68A" }}>
                Remote
              </span>
            )}
          </p>
          <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
            {salary ?? "Salary not disclosed"}
            {formatExperience(job) && ` · ${formatExperience(job)}`}
          </p>
        </div>
        {match.match_score != null ? (
          <ScoreBadge score={match.match_score} />
        ) : job.source === "user_submitted" ? (
          // No pipeline score exists for a job the user brought themselves —
          // showing a computed-looking % here would be exactly the fake
          // statistic this product refuses. The recruiter verdict below is
          // the real signal.
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold" style={{ background: "var(--surface-muted)", color: "var(--text-muted)", border: "1px solid var(--border)" }}>
            Added by you
          </span>
        ) : null}
      </div>

      {/* Compact Fit Check row — the full analysis lives in the modal, which
          keeps cards short (especially on phones, where the old inline block
          made every card a wall of chips). */}
      {evaluation && verdictStyle ? (
        <div className="flex flex-wrap items-center gap-3">
          <span
            className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold"
            style={{ background: verdictStyle.bg, color: verdictStyle.color, border: `1px solid ${verdictStyle.border}` }}
          >
            {verdictStyle.label}
          </span>
          <button
            type="button"
            onClick={() => setReviewOpen(true)}
            className="text-xs font-medium hover:underline"
            style={{ color: "var(--primary)" }}
          >
            View Fit Check →
          </button>
        </div>
      ) : (
        <AnalyzeButton
          userId={userId}
          token={token}
          matchId={match.id}
          onResult={(e) => { setEvaluation(e); setReviewOpen(true); }}
        />
      )}
      {reviewOpen && evaluation && (
        <FitCheckModal
          userId={userId}
          token={token}
          match={match}
          evaluation={evaluation}
          onClose={() => setReviewOpen(false)}
          onEvalChange={setEvaluation}
        />
      )}

      <div className="flex flex-wrap gap-3">
        {match.pdf_url ? (
          <a
            href={match.pdf_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
            style={{ background: "var(--primary)" }}
          >
            <GlassIcon icon={Download} tone="slate" size="sm" />
            View Tailored Resume
          </a>
        ) : pdfStuckOrFailed ? (
          <RetryPdfButton userId={userId} token={token} matchId={match.id} />
        ) : pdfInProgress ? (
          <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            <Clock size={16} strokeWidth={1.75} />
            Resume generating…
          </span>
        ) : (
          <GenerateResumeButton userId={userId} token={token} matchId={match.id} />
        )}

        <CoverLetterButton userId={userId} token={token} match={match} />
        <EditResumeButton userId={userId} token={token} match={match} />

        {hasApply ? (
          <a
            href={`${API_URL}/r/${match.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)]"
            style={{ border: "1px solid var(--border)", color: "var(--text)" }}
          >
            <ExternalLink size={16} strokeWidth={1.75} />
            Apply Now
          </a>
        ) : (
          <span className="inline-flex items-center px-4 py-2.5 rounded-md text-sm" style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            Apply link coming soon
          </span>
        )}

        <SaveButton userId={userId} token={token} match={match} />
        <AppliedButton userId={userId} token={token} match={match} />
        {(match.status === "applied" || match.applied_at) && (
          <ApplicationStatusSelect userId={userId} token={token} match={match} />
        )}
      </div>

      <div className="pt-3 flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid var(--border)" }}>
        {match.pdf_url ? (
          <ResumeFeedback userId={userId} token={token} match={match} />
        ) : <span />}
        <div className="flex flex-wrap items-center gap-4">
          {match.match_breakdown && <WhyThisMatched breakdown={match.match_breakdown} />}
          <NotRelevant userId={userId} token={token} match={match} />
        </div>
      </div>
    </Card>
  );
}

// ── AI Application Review — add a job YOU found, review it, then decide ───────
// Three-step contract mirroring the resume-upload flow: extract → the user
// REVIEWS/corrects what we read → confirm → recruiter verdict + CTAs.
// Nothing is stored until the user confirms the details are right.
type IntakeMode = "link" | "text" | "screenshot";

interface JobDraft {
  title: string;
  company: string;
  location: string;
  description: string;
  employment_type: string;
  is_remote: boolean;
}

function AddJobPanel({ userId, token }: { userId: string; token: string }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<IntakeMode>("link");
  const [step, setStep] = useState<"input" | "review" | "result">("input");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [draft, setDraft] = useState<JobDraft>({ title: "", company: "", location: "", description: "", employment_type: "", is_remote: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ matchId: string; eval: RecruiterEval | null } | null>(null);

  const extract = async () => {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      if (mode === "link") form.append("url", url.trim());
      if (mode === "text") form.append("text", text);
      if (mode === "screenshot" && file) form.append("image", file);
      const res = await fetch(`${API_URL}/api/users/${userId}/job-intake/extract?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.detail || "Couldn't read that — try pasting the job text instead.");
        return;
      }
      setDraft({
        title: data.draft.title || "",
        company: data.draft.company || "",
        location: data.draft.location || "",
        description: data.draft.description || "",
        employment_type: data.draft.employment_type || "",
        is_remote: !!data.draft.is_remote,
      });
      setStep("review");
    } catch {
      setError("Couldn't reach the server — try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/job-intake/confirm?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          company: draft.company || null,
          location: draft.location || null,
          description: draft.description,
          employment_type: draft.employment_type || null,
          is_remote: draft.is_remote,
          url: mode === "link" ? url.trim() || null : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.detail || "Couldn't save that job — try again in a moment.");
        return;
      }
      setResult({ matchId: data.match_id, eval: data.recruiter_eval || null });
      setStep("result");
      // The new match now exists server-side — refetch so its card (with
      // cover letter / applied / feedback actions) appears below.
      window.dispatchEvent(new Event(REFRESH_EVENT));
    } catch {
      setError("Couldn't reach the server — try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setStep("input");
    setUrl("");
    setText("");
    setFile(null);
    setResult(null);
    setError("");
  };

  const canExtract =
    (mode === "link" && url.trim().length > 8) ||
    (mode === "text" && text.trim().length > 40) ||
    (mode === "screenshot" && !!file);

  const inputStyle = { background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text)" } as const;

  if (!open) {
    return (
      <Card className="p-5 mb-10 animate-fade-in">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold" style={{ color: "var(--text)" }}>Found a job somewhere else?</h2>
            <p className="text-sm mt-0.5" style={{ color: "var(--text-muted)" }}>
              Paste its link, text, or a screenshot — the AI recruiter runs a Fit Check before you spend a resume on it.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
            style={{ background: "var(--primary)" }}
          >
            <Sparkles size={16} strokeWidth={1.75} />
            Fit Check a job
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6 mb-10 space-y-4 animate-fade-in">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold" style={{ color: "var(--text)" }}>
          {step === "input" ? "Fit Check a job you found" : step === "review" ? "Is this correct?" : "Your Fit Check"}
        </h2>
        <button type="button" onClick={() => { reset(); setOpen(false); }} className="text-sm hover:underline" style={{ color: "var(--text-muted)" }}>
          Close
        </button>
      </div>

      {step === "input" && (
        <>
          <div className="flex gap-2">
            {([["link", "Paste a link"], ["text", "Paste the text"], ["screenshot", "Upload a screenshot"]] as [IntakeMode, string][]).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => { setMode(m); setError(""); }}
                className="px-3 py-1.5 rounded-full text-xs font-medium border transition"
                style={mode === m
                  ? { background: "var(--primary)", color: "#fff", borderColor: "var(--primary)" }
                  : { borderColor: "var(--border)", color: "var(--text-muted)" }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "link" && (
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://… the job posting's page"
              className="w-full px-3 py-2.5 rounded-md text-sm outline-none"
              style={inputStyle}
            />
          )}
          {mode === "text" && (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste the whole job posting here — title, company, requirements, everything."
              rows={6}
              className="w-full px-3 py-2.5 rounded-md text-sm outline-none resize-y"
              style={inputStyle}
            />
          )}
          {mode === "screenshot" && (
            <div>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-sm"
                style={{ color: "var(--text-muted)" }}
              />
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                PNG, JPEG or WebP, up to 5MB. Crop to just the job posting for the best read.
              </p>
            </div>
          )}

          {error && <p className="text-sm" style={{ color: "var(--coral)" }}>{error}</p>}

          <button
            type="button"
            onClick={extract}
            disabled={!canExtract || busy}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ background: "var(--primary)" }}
          >
            {busy ? "Reading the job…" : "Read this job"}
          </button>
        </>
      )}

      {step === "review" && (
        <>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Here&apos;s what we read — fix anything that&apos;s wrong before the analysis. The verdict is only as good as these details.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Job title *</label>
              <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md text-sm outline-none" style={inputStyle} />
            </div>
            <div>
              <label className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Company</label>
              <input value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md text-sm outline-none" style={inputStyle} />
            </div>
            <div>
              <label className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Location</label>
              <input value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md text-sm outline-none" style={inputStyle} />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm" style={{ color: "var(--text)" }}>
                <input type="checkbox" checked={draft.is_remote} onChange={(e) => setDraft({ ...draft, is_remote: e.target.checked })} />
                Remote job
              </label>
            </div>
          </div>
          <div>
            <label className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Job description *</label>
            <textarea
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              rows={7}
              className="w-full mt-1 px-3 py-2 rounded-md text-sm outline-none resize-y"
              style={inputStyle}
            />
          </div>

          {error && <p className="text-sm" style={{ color: "var(--coral)" }}>{error}</p>}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={confirm}
              disabled={busy || !draft.title.trim() || !draft.description.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              style={{ background: "var(--primary)" }}
            >
              <Sparkles size={16} strokeWidth={1.75} />
              {busy ? "Running your Fit Check…" : "Looks right — run Fit Check"}
            </button>
            <button type="button" onClick={reset} className="text-sm hover:underline self-center" style={{ color: "var(--text-muted)" }}>
              Start over
            </button>
          </div>
        </>
      )}

      {step === "result" && result && (
        <>
          {result.eval ? (
            <RecruiterInsight evaluation={result.eval} />
          ) : (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              The job is saved, but the AI recruiter is busy right now — its card below has an
              &quot;Run Fit Check&quot; button to try again in a minute.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <GenerateResumeButton userId={userId} token={token} matchId={result.matchId} />
            <button type="button" onClick={reset} className="text-sm hover:underline" style={{ color: "var(--text-muted)" }}>
              Check another job
            </button>
          </div>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            This job now lives under &quot;Jobs you added&quot; below — cover letter, apply tracking and feedback are all on its card.
          </p>
        </>
      )}
    </Card>
  );
}

// ── T-012: Digest Time Picker ─────────────────────────────────────────────────
const TIME_SLOTS = [
  { label: "6:00 AM", value: "06:00:00" },
  { label: "7:00 AM", value: "07:00:00" },
  { label: "8:00 AM", value: "08:00:00" },
  { label: "9:00 AM", value: "09:00:00" },
];

function DigestTimePicker({
  userId,
  token,
  currentTime,
}: {
  userId: string;
  token: string;
  currentTime?: string | null;
}) {
  const [selected, setSelected] = useState(currentTime || "07:00:00");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  async function save(time: string) {
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/preferences?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferred_digest_time: time }),
      });
      if (res.ok) {
        setSelected(time);
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-3">
        <Clock size={18} strokeWidth={1.75} style={{ color: "var(--primary)" }} />
        <span className="text-sm font-semibold" style={{ color: "var(--text)" }}>Daily Digest Time</span>
        {saved && <span className="text-xs text-green-500 animate-fade-in ml-auto">Saved!</span>}
      </div>
      <div className="flex gap-2 flex-wrap mb-2">
        {TIME_SLOTS.map((slot) => (
          <button
            key={slot.value}
            disabled={saving}
            onClick={() => save(slot.value)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all border ${
              selected === slot.value
                ? "bg-[var(--primary)] border-[var(--primary)] text-white"
                : "bg-transparent border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--primary)] hover:text-[var(--text)]"
            }`}
          >
            {slot.label}
          </button>
        ))}
      </div>
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>Your digest will arrive around this time each morning (IST)</p>
    </Card>
  );
}

// ── Loading skeleton ─────────────────────────────────────────────────────────────
function DashboardSkeleton({ hint }: { hint?: string }) {
  return (
    <div className="max-w-4xl mx-auto px-6 py-10 space-y-8">
      {hint && (
        <p className="text-sm text-center" style={{ color: "var(--text-muted)" }}>{hint}</p>
      )}
      <div className="space-y-3">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-10 w-72" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
      </div>
      <div className="space-y-4">
        {[0, 1].map((i) => <Skeleton key={i} className="h-36 w-full" />)}
      </div>
    </div>
  );
}

// Render's free tier is a single instance with no redundancy — it can go
// idle (cold start ~50s) or briefly restart mid-request. A single failed
// fetch there is not "your profile is broken", it's "the server was
// asleep" — retry with backoff before showing a hard error. Only retries
// network-level failures and 5xx (server-side); a 4xx like "profile not
// found" is a real error and fails immediately.
const DASHBOARD_RETRY_DELAYS_MS = [0, 5000, 15000, 30000];

class TokenRejectedError extends Error {}

async function fetchDashboardWithRetry(
  userId: string,
  token: string,
  onAttempt?: (attempt: number, total: number) => void
): Promise<{ user: User; jobs: UserJob[] }> {
  let lastError: Error = new Error("Failed to load dashboard.");

  for (let attempt = 0; attempt < DASHBOARD_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      onAttempt?.(attempt, DASHBOARD_RETRY_DELAYS_MS.length);
      await new Promise((resolve) => setTimeout(resolve, DASHBOARD_RETRY_DELAYS_MS[attempt]));
    }
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/dashboard?t=${encodeURIComponent(token)}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        return { user: data.user, jobs: (data.jobs as any) || [] };
      }
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) throw new TokenRejectedError(body.detail || "This link is invalid or has expired.");
      lastError = new Error(body.detail || "Failed to load dashboard.");
      if (res.status < 500) break; // real error (e.g. 404) — retrying won't help
    } catch (e: any) {
      if (e instanceof TokenRejectedError) throw e;
      // fetch() threw — network-level failure (server unreachable/restarting, { credentials: "include" })
      lastError = new Error(e.message || "Failed to load dashboard.");
    }
  }
  throw lastError;
}

// ── Invite a friend — measurable sharing, no rewards/claims ─────────────────────
function InviteCard({ userId }: { userId: string }) {
  const [copied, setCopied] = useState(false);
  // Short ref (first UUID segment) — enough to attribute, not enough to
  // identify; the funnel meta is the only place it lands.
  const inviteUrl = typeof window !== "undefined"
    ? `${window.location.origin}/?ref=${userId.split("-")[0]}`
    : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — the visible URL below is selectable
    }
  };

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-2">
        <Sparkles size={18} strokeWidth={1.75} style={{ color: "var(--primary)" }} />
        <span className="text-sm font-semibold" style={{ color: "var(--text)" }}>Know someone job hunting?</span>
      </div>
      <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
        The beta is free — share your link and they get the same morning matches you do.
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <code
          className="flex-1 px-3 py-2 rounded-md text-xs truncate"
          style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
        >
          {inviteUrl}
        </code>
        <button
          type="button"
          onClick={copy}
          className="px-4 py-2 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
          style={{ background: "var(--primary)" }}
        >
          {copied ? "Copied!" : "Copy link"}
        </button>
      </div>
    </Card>
  );
}

// ── "Email me my dashboard link" — recovery for lost/legacy links ──────────────
function RequestLinkForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  const submit = async () => {
    if (!email.trim()) return;
    setState("sending");
    try {
      await fetch(`${API_URL}/api/users/request-dashboard-link`, { credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
    } catch {
      // same outcome either way — the message below is deliberately generic
    }
    setState("sent");
  };

  if (state === "sent") {
    return (
      <p className="text-sm" style={{ color: "var(--text-muted)" }}>
        If that email has an account, your dashboard link is on its way — check your inbox.
      </p>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row gap-2">
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        placeholder="you@email.com"
        className="flex-1 px-3 py-2.5 rounded-md text-sm outline-none focus:border-[var(--primary)]"
        style={{ border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}
      />
      <button
        type="button"
        onClick={submit}
        disabled={state === "sending" || !email.trim()}
        className="px-4 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
        style={{ background: "var(--primary)" }}
      >
        {state === "sending" ? "Sending…" : "Email me my link"}
      </button>
    </div>
  );
}

// ── Interactive Resume Editor + Live Template + Missing Skills ─────────────────
interface ResumeHeaderInfo {
  user_name: string;
  user_email: string;
  target_role: string;
  user_location: string;
  linkedin_url: string;
  portfolio_url: string;
  github_url: string;
}

interface CustomTemplateStyle {
  name: string;
  font_style: "serif" | "sans";
  header_style: "banner" | "centered" | "clean";
  accent_color: string;
  header_bg: string;
  header_text: string;
}

interface ProjectEntry {
  title: string;
  tech: string;
  description: string;
  learned: string;
}

function parseProjectsFromSection(raw: string): ProjectEntry[] {
  const lines = (raw || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const projects: ProjectEntry[] = [];
  let cur: ProjectEntry | null = null;
  for (const line of lines) {
    if (line.includes("|") && !/^[-•▸*]/.test(line)) {
      if (cur) projects.push(cur);
      const [title = "", tech = ""] = line.split("|").map((s) => s.trim());
      cur = { title, tech, description: "", learned: "" };
    } else if (!cur) {
      cur = { title: line.replace(/^[-•▸*]\s*/, ""), tech: "", description: "", learned: "" };
    } else {
      const clean = line.replace(/^[-•▸*]\s*/, "");
      if (!cur.description) {
        cur.description = clean;
      } else if (!cur.learned) {
        cur.learned = clean;
      } else {
        cur.learned = `${cur.learned}; ${clean}`;
      }
    }
  }
  if (cur) projects.push(cur);
  return projects;
}

function serializeProjectsToSection(items: ProjectEntry[]): string {
  return items
    .filter((p) => p.title.trim() || p.description.trim() || p.learned.trim())
    .map((p) => {
      const head = [p.title.trim() || "Project", p.tech.trim()].filter(Boolean).join(" | ");
      const bullets: string[] = [];
      if (p.description.trim()) bullets.push(`- ${p.description.trim()}`);
      if (p.learned.trim()) bullets.push(`- Learned/Impact: ${p.learned.trim().replace(/^Learned\/Impact:\s*/i, "")}`);
      return [head, ...bullets].join("\n");
    })
    .join("\n");
}

const SECTION_DEFS: { key: string; title: string; aliases: string[] }[] = [
  { key: "summary", title: "SUMMARY", aliases: ["SUMMARY", "PROFESSIONAL SUMMARY", "PROFILE"] },
  { key: "experience", title: "PROFESSIONAL EXPERIENCE", aliases: ["PROFESSIONAL EXPERIENCE", "EXPERIENCE", "WORK EXPERIENCE"] },
  { key: "projects", title: "PROJECTS", aliases: ["PROJECTS", "KEY PROJECTS", "SELECTED PROJECTS"] },
  { key: "skills", title: "SKILLS", aliases: ["SKILLS", "TECHNICAL SKILLS", "CORE SKILLS"] },
  { key: "education", title: "EDUCATION", aliases: ["EDUCATION"] },
  { key: "certifications", title: "CERTIFICATIONS", aliases: ["CERTIFICATIONS", "CERTIFICATES", "ACHIEVEMENTS"] },
];

const TEMPLATE_META: { id: string; label: string; desc: string; swatch: string }[] = [
  { id: "professional", label: "Professional", desc: "Serif · Crisp ATS", swatch: "#111827" },
  { id: "modern", label: "Modern", desc: "Indigo Banner · Sans", swatch: "#1E1B4B" },
  { id: "classic", label: "Classic", desc: "Centered Serif", swatch: "#374151" },
  { id: "minimal", label: "Minimal", desc: "Amber Accent · Clean", swatch: "#B45309" },
];

function parseSectionsFromText(text: string): Record<string, string> {
  const aliasMap: Record<string, string> = {};
  for (const s of SECTION_DEFS) {
    for (const a of s.aliases) aliasMap[a] = s.key;
  }
  const buckets: Record<string, string[]> = {
    summary: [],
    experience: [],
    projects: [],
    skills: [],
    education: [],
    certifications: [],
  };
  let current = "summary";
  for (const raw of (text || "").split("\n")) {
    const upper = raw.trim().toUpperCase().replace(/:$/, "");
    if (aliasMap[upper]) {
      current = aliasMap[upper];
    } else {
      buckets[current].push(raw);
    }
  }
  const out: Record<string, string> = {};
  for (const s of SECTION_DEFS) {
    out[s.key] = buckets[s.key].join("\n").trim();
  }
  return out;
}

function serializeSectionsToText(sections: Record<string, string>): string {
  const parts: string[] = [];
  for (const s of SECTION_DEFS) {
    const val = (sections[s.key] || "").trim();
    if (val) {
      parts.push(`${s.title}\n${val}`);
    }
  }
  return parts.join("\n\n");
}

function appendSkillToResume(text: string, skill: string): string {
  const clean = skill.trim();
  if (!clean) return text;
  const sections = parseSectionsFromText(text);
  const existing = (sections.skills || "").trim();
  const lowerExisting = existing.toLowerCase();
  if (lowerExisting.split(/[,|\n•]/).some((part) => part.trim() === clean.toLowerCase())) {
    return text;
  }
  if (!existing) {
    sections.skills = clean;
  } else if (existing.includes("\n") && !existing.includes(",")) {
    sections.skills = `${existing}\n• ${clean}`;
  } else {
    sections.skills = `${existing}, ${clean}`;
  }
  return serializeSectionsToText(sections);
}

function EditResumeButton({ userId, token, match }: { userId: string; token: string; match: UserJob }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resumeText, setResumeText] = useState("");
  const [originalText, setOriginalText] = useState("");
  const [templateName, setTemplateName] = useState("professional");
  const [customStyle, setCustomStyle] = useState<CustomTemplateStyle | null>(null);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);
  const [showProjectHelper, setShowProjectHelper] = useState(false);
  const [projectStory, setProjectStory] = useState("");
  const [projectAiBusy, setProjectAiBusy] = useState(false);
  const [editorMode, setEditorMode] = useState<"template" | "text">("template");
  const [headerInfo, setHeaderInfo] = useState<ResumeHeaderInfo>({
    user_name: "",
    user_email: "",
    target_role: "",
    user_location: "",
    linkedin_url: "",
    portfolio_url: "",
    github_url: "",
  });
  const [originalHeader, setOriginalHeader] = useState<ResumeHeaderInfo | null>(null);
  const [customSkill, setCustomSkill] = useState("");
  const [skillNotice, setSkillNotice] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(match.pdf_url);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const openEditor = async () => {
    setOpen(true);
    setLoading(true);
    setError("");
    setSavedNotice("");
    setSkillNotice("");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/resume?t=${encodeURIComponent(token)}`, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Couldn't load resume for editing.");
      setResumeText(data.resume_text || "");
      setOriginalText(data.resume_text || "");
      setTemplateName(data.template_name || "professional");
      setKeywords(Array.isArray(data.job_keywords) ? data.job_keywords : []);
      setPdfUrl(data.pdf_url || match.pdf_url);
      if (data.header_info) {
        setHeaderInfo(data.header_info);
        setOriginalHeader(data.header_info);
      }
    } catch (e: any) {
      setError(e.message || "Couldn't load resume.");
    } finally {
      setLoading(false);
    }
  };

  // Live keyword match % calculation as the user edits
  const lowerText = resumeText.toLowerCase();
  const matchedTerms = keywords.filter((kw) => lowerText.includes(kw));
  const missingTerms = keywords.filter((kw) => !lowerText.includes(kw));
  const liveMatchPct = keywords.length > 0
    ? Math.min(99, Math.max(10, Math.round((matchedTerms.length / keywords.length) * 100)))
    : Math.round(match.match_score || 75);

  const matchColor = liveMatchPct >= 75 ? "#15803D" : liveMatchPct >= 50 ? "#B45309" : "#B91C1C";
  const matchBarBg = liveMatchPct >= 75 ? "#16A34A" : liveMatchPct >= 50 ? "#F59E0B" : "#EF4444";

  const sections = parseSectionsFromText(resumeText);

  const updateSection = (key: string, value: string) => {
    const next = { ...sections, [key]: value };
    setResumeText(serializeSectionsToText(next));
  };

  const handleAddSkill = (skill: string) => {
    const clean = skill.trim();
    if (!clean) return;
    setResumeText((prev) => appendSkillToResume(prev, clean));
    setSkillNotice(`Added "${clean}" to Skills`);
    setTimeout(() => setSkillNotice(""), 2000);
  };

  const handleManualSkillSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customSkill.trim()) return;
    handleAddSkill(customSkill);
    setCustomSkill("");
  };

  const saveAndDownload = async () => {
    if (!resumeText.trim()) return;
    setSaving(true);
    setError("");
    setSavedNotice("");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/matches/${match.id}/resume?t=${encodeURIComponent(token)}`, {
        credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resume_text: resumeText,
          template_name: templateName,
          custom_style: templateName === "custom" ? customStyle : null,
          header_overrides: headerInfo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Couldn't save and render PDF.");
      setPdfUrl(data.pdf_url);
      setOriginalText(resumeText);
      setOriginalHeader(headerInfo);
      setSavedNotice("PDF updated! Opening download…");
      window.dispatchEvent(new Event(REFRESH_EVENT));
      if (data.pdf_url) {
        window.open(data.pdf_url, "_blank", "noopener,noreferrer");
      }
    } catch (e: any) {
      setError(e.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const isCustom = templateName === "custom" && !!customStyle;
  const isModern = isCustom ? customStyle.header_style === "banner" : templateName === "modern";
  const isClassic = isCustom ? customStyle.header_style === "centered" : templateName === "classic";
  const isMinimal = !isCustom && templateName === "minimal";
  const isSerif = isCustom ? customStyle.font_style === "serif" : templateName === "professional" || isClassic;
  const accentColor = isCustom
    ? customStyle.accent_color
    : isModern
    ? "#312E81"
    : isMinimal
    ? "#B45309"
    : "#111827";
  const headerBg = isCustom && isModern ? customStyle.header_bg : isModern ? "#1E1B4B" : "#FFFFFF";
  const headerFg = isCustom && isModern ? customStyle.header_text : isModern ? "#FFFFFF" : "#111827";
  const headerMuted = isModern ? "rgba(255,255,255,0.8)" : "#4B5563";

  const projectItems = parseProjectsFromSection(sections.projects || "");
  const updateProjects = (nextItems: ProjectEntry[]) => {
    updateSection("projects", serializeProjectsToSection(nextItems));
  };

  const handleUploadTemplate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingTemplate(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API_URL}/api/users/${userId}/resume/extract-template-style?t=${encodeURIComponent(token)}`, {
        credentials: "include",
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.custom_style) throw new Error(data.detail || "Could not read template style.");
      setCustomStyle(data.custom_style);
      setTemplateName("custom");
      setSavedNotice(`Applied "${data.custom_style.name}" style from your upload!`);
      setTimeout(() => setSavedNotice(""), 3000);
    } catch (err: any) {
      setError(err.message || "Template upload failed.");
    } finally {
      setUploadingTemplate(false);
    }
  };

  const handlePolishProject = async () => {
    if (!projectStory.trim()) return;
    setProjectAiBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/resume/polish-project?t=${encodeURIComponent(token)}`, {
        credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ story: projectStory, job_title: match.jobs.title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.project) throw new Error(data.detail || "Could not polish project.");
      updateProjects([...projectItems, data.project]);
      setProjectStory("");
      setShowProjectHelper(false);
    } catch (err: any) {
      setError(err.message || "AI project helper failed.");
    } finally {
      setProjectAiBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openEditor}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition hover:bg-[var(--surface-muted)]"
        style={{ border: "1px solid var(--border)", color: "var(--text)" }}
      >
        <GlassIcon icon={Pencil} tone="amber" size="sm" />
        Edit Resume
      </button>

      {open && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-5" onClick={() => setOpen(false)}>
            <div
              className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-xl shadow-2xl overflow-hidden"
              style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header + Live Match % */}
              <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4" style={{ borderBottom: "1px solid var(--border)" }}>
                <div>
                  <h3 className="text-base font-bold" style={{ color: "var(--text)" }}>
                    Resume Template Studio — {match.jobs.title}
                  </h3>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {match.jobs.company} · Edit directly inside the template, switch templates, or add missing skills with one click
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {/* View Mode Toggle */}
                  <div className="inline-flex rounded-lg p-0.5" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)" }}>
                    <button
                      type="button"
                      onClick={() => setEditorMode("template")}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition"
                      style={{
                        background: editorMode === "template" ? "var(--surface)" : "transparent",
                        color: editorMode === "template" ? "var(--text)" : "var(--text-muted)",
                        boxShadow: editorMode === "template" ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                      }}
                    >
                      <Eye size={13} /> Visual Template
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorMode("text")}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition"
                      style={{
                        background: editorMode === "text" ? "var(--surface)" : "transparent",
                        color: editorMode === "text" ? "var(--text)" : "var(--text-muted)",
                        boxShadow: editorMode === "text" ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                      }}
                    >
                      <FileText size={13} /> Plain Text
                    </button>
                  </div>

                  {/* Live Match % */}
                  <div className="px-3 py-1.5 rounded-lg" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)" }}>
                    <div className="flex items-center justify-between gap-3 text-xs font-semibold">
                      <span style={{ color: "var(--text-muted)" }}>Live Match</span>
                      <span style={{ color: matchColor }}>{liveMatchPct}%</span>
                    </div>
                    <div className="w-24 h-1.5 rounded-full mt-1 overflow-hidden" style={{ background: "var(--border)" }}>
                      <div className="h-full rounded-full transition-all duration-200" style={{ width: `${liveMatchPct}%`, background: matchBarBg }} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="px-2.5 py-1.5 rounded-md text-xs font-semibold hover:bg-[var(--surface-muted)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Close
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: Template Switcher + Interactive Resume Sheet */}
                <div className="lg:col-span-8 flex flex-col gap-4">
                  {loading ? (
                    <Skeleton className="h-96 w-full" />
                  ) : (
                    <>
                      {/* Template Switcher Bar */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold mr-1" style={{ color: "var(--text-muted)" }}>
                          <LayoutTemplate size={14} /> Template:
                        </span>
                        {TEMPLATE_META.map((tpl) => {
                          const active = templateName === tpl.id;
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => setTemplateName(tpl.id)}
                              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition"
                              style={{
                                background: active ? "var(--surface-muted)" : "transparent",
                                border: active ? `1.5px solid ${tpl.swatch}` : "1px solid var(--border)",
                                color: "var(--text)",
                              }}
                            >
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: tpl.swatch }} />
                              <span>{tpl.label}</span>
                            </button>
                          );
                        })}
                        {customStyle && (
                          <button
                            type="button"
                            onClick={() => setTemplateName("custom")}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition"
                            style={{
                              background: templateName === "custom" ? "var(--surface-muted)" : "transparent",
                              border: templateName === "custom" ? `1.5px solid ${customStyle.accent_color}` : "1px solid var(--border)",
                              color: "var(--text)",
                            }}
                          >
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: customStyle.accent_color }} />
                            <span>{customStyle.name}</span>
                          </button>
                        )}
                        <label
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition hover:bg-[var(--surface-muted)]"
                          style={{ border: "1px dashed var(--border)", color: "var(--primary)" }}
                          title="Upload a PNG/JPG/PDF of a resume template you like to match its style"
                        >
                          <Plus size={13} />
                          <span>{uploadingTemplate ? "Reading template…" : "Upload Template (Img/PDF)"}</span>
                          <input
                            type="file"
                            accept="image/*,.pdf"
                            onChange={handleUploadTemplate}
                            disabled={uploadingTemplate}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {editorMode === "template" ? (
                        /* Interactive A4-style Resume Template */
                        <div
                          className="rounded-lg shadow-md overflow-hidden border"
                          style={{
                            background: "#FFFFFF",
                            color: "#111827",
                            borderColor: "#E5E7EB",
                            fontFamily: isSerif ? "Georgia, 'Times New Roman', serif" : "system-ui, -apple-system, sans-serif",
                          }}
                        >
                          {/* Editable Template Header */}
                          <div
                            className={`px-7 py-5 ${isClassic ? "text-center" : ""}`}
                            style={{
                              background: headerBg,
                              color: headerFg,
                              borderBottom: isModern ? "none" : `1.5px solid ${accentColor}`,
                            }}
                          >
                            <input
                              type="text"
                              value={headerInfo.user_name}
                              onChange={(e) => setHeaderInfo({ ...headerInfo, user_name: e.target.value })}
                              placeholder="Your Full Name"
                              className={`w-full bg-transparent text-xl font-bold outline-none border-b border-transparent focus:border-current/40 ${isClassic ? "text-center" : ""}`}
                            />
                            <input
                              type="text"
                              value={headerInfo.target_role}
                              onChange={(e) => setHeaderInfo({ ...headerInfo, target_role: e.target.value })}
                              placeholder="Target Role / Headline (e.g. Full Stack Developer)"
                              className={`w-full bg-transparent text-xs mt-1 outline-none border-b border-transparent focus:border-current/40 ${isClassic ? "text-center" : ""}`}
                              style={{ color: headerMuted }}
                            />
                            <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 mt-2.5 text-[11px] ${isClassic ? "text-center" : ""}`}>
                              <input
                                type="text"
                                value={headerInfo.user_email}
                                onChange={(e) => setHeaderInfo({ ...headerInfo, user_email: e.target.value })}
                                placeholder="Email"
                                className="bg-transparent outline-none border-b border-dashed border-current/25 focus:border-current px-1 py-0.5"
                                style={{ color: headerMuted }}
                              />
                              <input
                                type="text"
                                value={headerInfo.user_location}
                                onChange={(e) => setHeaderInfo({ ...headerInfo, user_location: e.target.value })}
                                placeholder="Location (e.g. Remote / Bengaluru)"
                                className="bg-transparent outline-none border-b border-dashed border-current/25 focus:border-current px-1 py-0.5"
                                style={{ color: headerMuted }}
                              />
                              <input
                                type="text"
                                value={headerInfo.linkedin_url}
                                onChange={(e) => setHeaderInfo({ ...headerInfo, linkedin_url: e.target.value })}
                                placeholder="LinkedIn URL"
                                className="bg-transparent outline-none border-b border-dashed border-current/25 focus:border-current px-1 py-0.5"
                                style={{ color: headerMuted }}
                              />
                              <input
                                type="text"
                                value={headerInfo.portfolio_url}
                                onChange={(e) => setHeaderInfo({ ...headerInfo, portfolio_url: e.target.value })}
                                placeholder="Portfolio URL"
                                className="bg-transparent outline-none border-b border-dashed border-current/25 focus:border-current px-1 py-0.5"
                                style={{ color: headerMuted }}
                              />
                              <input
                                type="text"
                                value={headerInfo.github_url}
                                onChange={(e) => setHeaderInfo({ ...headerInfo, github_url: e.target.value })}
                                placeholder="GitHub URL"
                                className="bg-transparent outline-none border-b border-dashed border-current/25 focus:border-current px-1 py-0.5"
                                style={{ color: headerMuted }}
                              />
                            </div>
                          </div>

                          {/* Editable Resume Sections */}
                          <div className="px-7 py-5 space-y-5">
                            {SECTION_DEFS.map((sec) => {
                              const val = sections[sec.key] || "";
                              const lineCount = Math.max(2, Math.min(12, val.split("\n").length + (val.length > 180 ? 2 : 0)));

                              if (sec.key === "projects") {
                                return (
                                  <div key={sec.key} className="space-y-3">
                                    <div
                                      className="flex items-center justify-between pb-1"
                                      style={{ borderBottom: `1.5px solid ${accentColor}` }}
                                    >
                                      <span className="text-xs font-bold tracking-wider uppercase" style={{ color: accentColor }}>
                                        {sec.title}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setShowProjectHelper((v) => !v)}
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded hover:bg-gray-100"
                                        style={{ color: accentColor }}
                                      >
                                        <Plus size={12} /> Add Project
                                      </button>
                                    </div>

                                    {/* Optional AI Project Helper ("Tell me about your project") or Manual */}
                                    {showProjectHelper && (
                                      <div className="rounded-lg p-3.5 bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-xs font-bold text-indigo-950 inline-flex items-center gap-1.5">
                                            <Sparkles size={13} className="text-indigo-600" />
                                            Tell me about your project (optional)
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => setShowProjectHelper(false)}
                                            className="text-[11px] text-gray-500 hover:text-gray-800"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                        <p className="text-[11px] text-gray-600">
                                          Describe what you built, what tools you used, and what you learned — AI will format it into your template, or skip AI to fill fields yourself.
                                        </p>
                                        <textarea
                                          value={projectStory}
                                          onChange={(e) => setProjectStory(e.target.value)}
                                          rows={3}
                                          placeholder="e.g. I built an expense tracker using React and Firebase. I learned real-time state sync and chart rendering..."
                                          className="w-full rounded-md p-2 text-xs bg-white border border-indigo-200 text-gray-900 outline-none focus:border-indigo-500"
                                        />
                                        <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={handlePolishProject}
                                            disabled={projectAiBusy || !projectStory.trim()}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50"
                                          >
                                            <Sparkles size={12} />
                                            {projectAiBusy ? "Formatting…" : "Format with AI"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              updateProjects([
                                                ...projectItems,
                                                { title: "", tech: "", description: "", learned: "" },
                                              ]);
                                              setShowProjectHelper(false);
                                            }}
                                            className="px-3 py-1.5 rounded-md text-xs font-semibold border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                                          >
                                            Skip AI &amp; Fill Manually
                                          </button>
                                        </div>
                                      </div>
                                    )}

                                    {projectItems.length === 0 ? (
                                      <div className="rounded-md border border-dashed border-gray-300 p-3 text-xs text-gray-500 flex items-center justify-between gap-3">
                                        <span>No projects yet — add one to show how it will appear in your PDF.</span>
                                        <button
                                          type="button"
                                          onClick={() => setShowProjectHelper(true)}
                                          className="px-2.5 py-1 rounded text-xs font-semibold text-white shrink-0"
                                          style={{ background: accentColor }}
                                        >
                                          + Add Project
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="space-y-3">
                                        {projectItems.map((proj, idx) => (
                                          <div key={idx} className="rounded-md p-2.5 border border-gray-200 bg-gray-50/50 space-y-1.5">
                                            <div className="flex items-start justify-between gap-2">
                                              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                <input
                                                  type="text"
                                                  value={proj.title}
                                                  onChange={(e) => {
                                                    const copy = [...projectItems];
                                                    copy[idx] = { ...copy[idx], title: e.target.value };
                                                    updateProjects(copy);
                                                  }}
                                                  placeholder="Project Name (e.g. AI Resume Copilot)"
                                                  className="bg-transparent text-[13px] font-bold text-gray-900 outline-none border-b border-dashed border-gray-300 focus:border-blue-500 px-1 py-0.5"
                                                />
                                                <input
                                                  type="text"
                                                  value={proj.tech}
                                                  onChange={(e) => {
                                                    const copy = [...projectItems];
                                                    copy[idx] = { ...copy[idx], tech: e.target.value };
                                                    updateProjects(copy);
                                                  }}
                                                  placeholder="Tech Stack / Link (e.g. React, Node.js)"
                                                  className="bg-transparent text-[12px] italic text-gray-600 outline-none border-b border-dashed border-gray-300 focus:border-blue-500 px-1 py-0.5"
                                                />
                                              </div>
                                              <button
                                                type="button"
                                                onClick={() => updateProjects(projectItems.filter((_, i) => i !== idx))}
                                                className="text-[11px] text-gray-400 hover:text-red-600 px-1.5 py-0.5"
                                                title="Remove project"
                                              >
                                                Remove
                                              </button>
                                            </div>
                                            <div className="pl-2 space-y-1">
                                              <div className="flex items-start gap-1.5 text-[12.5px] text-gray-800">
                                                <span className="mt-0.5 text-gray-400">•</span>
                                                <input
                                                  type="text"
                                                  value={proj.description}
                                                  onChange={(e) => {
                                                    const copy = [...projectItems];
                                                    copy[idx] = { ...copy[idx], description: e.target.value };
                                                    updateProjects(copy);
                                                  }}
                                                  placeholder="What this project does / what you built..."
                                                  className="flex-1 bg-transparent outline-none border-b border-transparent focus:border-blue-400 py-0.5"
                                                />
                                              </div>
                                              <div className="flex items-start gap-1.5 text-[12.5px] text-gray-800">
                                                <span className="mt-0.5 text-gray-400">•</span>
                                                <input
                                                  type="text"
                                                  value={proj.learned}
                                                  onChange={(e) => {
                                                    const copy = [...projectItems];
                                                    copy[idx] = { ...copy[idx], learned: e.target.value };
                                                    updateProjects(copy);
                                                  }}
                                                  placeholder="What you learned / key outcome or impact..."
                                                  className="flex-1 bg-transparent outline-none border-b border-transparent focus:border-blue-400 py-0.5"
                                                />
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <div key={sec.key} className="group">
                                  <div
                                    className="flex items-center justify-between pb-1 mb-1.5"
                                    style={{ borderBottom: `1.5px solid ${accentColor}` }}
                                  >
                                    <span
                                      className="text-xs font-bold tracking-wider uppercase"
                                      style={{ color: accentColor }}
                                    >
                                      {sec.title}
                                    </span>
                                    {!val && (
                                      <span className="text-[10px] text-gray-400">
                                        Optional — type below to include in PDF
                                      </span>
                                    )}
                                  </div>
                                  <textarea
                                    value={val}
                                    onChange={(e) => updateSection(sec.key, e.target.value)}
                                    rows={val ? lineCount : 2}
                                    placeholder={`Add ${sec.title.toLowerCase()} details here...`}
                                    className="w-full bg-transparent text-[13px] leading-relaxed text-gray-800 outline-none resize-y rounded p-1.5 -mx-1.5 transition hover:bg-gray-50 focus:bg-blue-50/30 focus:ring-1 focus:ring-blue-300"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        /* Raw Plain Text Mode */
                        <textarea
                          value={resumeText}
                          onChange={(e) => setResumeText(e.target.value)}
                          rows={22}
                          className="w-full rounded-lg p-3.5 text-sm font-mono leading-relaxed outline-none focus:border-[var(--primary)]"
                          style={{ background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text)" }}
                        />
                      )}
                    </>
                  )}
                </div>

                {/* Right: Live Keyword Coach + One-Click & Manual Missing Skills */}
                <div className="lg:col-span-4 space-y-4">
                  {/* Matched Keywords */}
                  <div className="rounded-lg p-4" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)" }}>
                    <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: "#15803D" }}>
                      Matched Keywords ({matchedTerms.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {matchedTerms.length === 0 ? (
                        <span className="text-xs" style={{ color: "var(--text-muted)" }}>None matched yet.</span>
                      ) : (
                        matchedTerms.map((kw) => (
                          <span key={kw} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: "#DCFCE7", color: "#15803D" }}>
                            <Check size={11} /> {kw}
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Missing Skills — One-Click Add + Manual Entry */}
                  <div className="rounded-lg p-4 space-y-3" style={{ background: "var(--surface-muted)", border: "1px solid var(--border)" }}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "#B45309" }}>
                        Missing Skills ({missingTerms.length})
                      </div>
                      {missingTerms.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            let next = resumeText;
                            for (const kw of missingTerms) next = appendSkillToResume(next, kw);
                            setResumeText(next);
                            setSkillNotice(`Added ${missingTerms.length} skills`);
                            setTimeout(() => setSkillNotice(""), 2000);
                          }}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded hover:opacity-80"
                          style={{ background: "#FEF3C7", color: "#92400E" }}
                        >
                          + Add all
                        </button>
                      )}
                    </div>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      Click any skill to add it directly to your Skills section, or enter one manually below.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {missingTerms.length === 0 ? (
                        <span className="text-xs font-medium" style={{ color: "#15803D" }}>Great keyword coverage!</span>
                      ) : (
                        missingTerms.map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            onClick={() => handleAddSkill(kw)}
                            title={`Click to add "${kw}" to your resume`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition hover:scale-[1.03] active:scale-95 cursor-pointer"
                            style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FDE68A" }}
                          >
                            <Plus size={11} /> {kw}
                          </button>
                        ))
                      )}
                    </div>

                    {/* Manual Skill Entry */}
                    <form onSubmit={handleManualSkillSubmit} className="pt-2 border-t flex gap-2" style={{ borderColor: "var(--border)" }}>
                      <input
                        type="text"
                        value={customSkill}
                        onChange={(e) => setCustomSkill(e.target.value)}
                        placeholder="Add custom skill (e.g. Docker)…"
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-xs outline-none"
                        style={{ background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text)" }}
                      />
                      <button
                        type="submit"
                        disabled={!customSkill.trim()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
                        style={{ background: "var(--primary)" }}
                      >
                        <Plus size={12} /> Add
                      </button>
                    </form>
                    {skillNotice && (
                      <div className="text-xs font-medium" style={{ color: "#15803D" }}>
                        {skillNotice}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid var(--border)" }}>
                <div className="text-xs">
                  {error && <span style={{ color: "var(--coral)" }}>{error}</span>}
                  {savedNotice && <span style={{ color: "#15803D" }}>{savedNotice}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {(resumeText !== originalText || (originalHeader && JSON.stringify(headerInfo) !== JSON.stringify(originalHeader))) && (
                    <button
                      type="button"
                      onClick={() => {
                        setResumeText(originalText);
                        if (originalHeader) setHeaderInfo(originalHeader);
                      }}
                      className="px-3.5 py-2 rounded-md text-xs font-semibold transition hover:bg-[var(--surface-muted)]"
                      style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}
                    >
                      Reset edits
                    </button>
                  )}
                  {pdfUrl && (
                    <a
                      href={pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition hover:bg-[var(--surface-muted)]"
                      style={{ border: "1px solid var(--border)", color: "var(--text)" }}
                    >
                      <Download size={14} /> Current PDF
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={saveAndDownload}
                    disabled={saving || loading || !resumeText.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                    style={{ background: "var(--primary)" }}
                  >
                    <Download size={15} />
                    {saving ? "Rendering PDF…" : "Save & Generate PDF"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}

// ── Download Plain Resume ───────────────────────────────────────────────────
function DownloadPlainResumeButton({ userId, token }: { userId: string; token: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/users/${userId}/resume/plain-download?t=${encodeURIComponent(token)}`, { credentials: "include",
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.pdf_url) {
        window.open(data.pdf_url, "_blank");
      } else {
        setError(data.detail || "Couldn't generate resume right now.");
      }
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={download}
        disabled={loading}
        className="w-full py-1.5 px-3 rounded-md text-xs font-semibold text-center transition hover:opacity-90 disabled:opacity-50"
        style={{ background: "var(--surface-muted)", color: "var(--text)", border: "1px solid var(--border)" }}
      >
        {loading ? "Generating..." : "Download Plain Resume"}
      </button>
      {error && <p className="text-xs text-center" style={{ color: "var(--coral)" }}>{error}</p>}
    </div>
  );
}

// ── Theme Toggle ──────────────────────────────────────────────────────────────
function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const isDark = document.documentElement.classList.contains("dark") || 
      (window.matchMedia("(prefers-color-scheme: dark)").matches && !document.documentElement.classList.contains("light"));
    setTheme(isDark ? "dark" : "light");
    if (isDark) document.documentElement.classList.add("dark");
  }, []);

  const toggle = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    if (next === "dark") {
      document.documentElement.classList.add("dark");
      document.documentElement.classList.remove("light");
    } else {
      document.documentElement.classList.add("light");
      document.documentElement.classList.remove("dark");
    }
  };

  return (
    <button
      onClick={toggle}
      className="p-2 rounded-full hover:bg-[var(--surface-muted)] transition-colors"
      style={{ color: "var(--text-muted)" }}
      aria-label="Toggle dark mode"
    >
      {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
    </button>
  );
}

// ── Dashboard Content ──────────────────────────────────────────────────────────
function DashboardContent() {
  const params = useSearchParams();
  const paramToken = params.get("t");

  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [allJobs, setAllJobs] = useState<UserJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorKind, setErrorKind] = useState<"no-profile" | "load-failed" | "bad-token">("load-failed");
  const [retryHint, setRetryHint] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // Clicking the "Resumes Ready" stat card filters the whole page down to
  // matches with a finished PDF; clicking again clears it.
  const [showOnlyReady, setShowOnlyReady] = useState(false);
  // One-time view filter by job location — never persisted, never touches
  // the saved preferred_locations. "" = off, "__remote__" = remote jobs,
  // anything else = exact location string from the loaded jobs.
  const [locationFilter, setLocationFilter] = useState("");
  // "Only jobs I clearly qualify for" — hides jobs whose experience
  // requirement we couldn't read. Seeded from the saved preference once the
  // dashboard loads; toggling it filters instantly AND persists so future
  // matching + the digest honor it too.
  const [hideUnknownExp, setHideUnknownExp] = useState(false);
  // Today's list is capped by default — pipeline re-runs in a single day
  // can pile up dozens of matches and bury the page.
  const [showAllToday, setShowAllToday] = useState(false);

  const today = new Date().toISOString().split("T")[0];

  // PDF generate/retry buttons fire this after giving the render time to
  // finish — refetching turns "Generating…" into the Download button
  // without the user having to reload manually.
  useEffect(() => {
    const onRefresh = () => setReloadKey((k) => k + 1);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(REFRESH_EVENT, onRefresh);
  }, []);

  useEffect(() => {
    // The signed token comes from the URL (email links) or from what this
    // browser stored at signup/last visit — a bare user_id is no longer
    // enough to load anything (backend/core/access_token.py). Old
    // ?user_id= links land in the "request a fresh link" flow below.
    const activeToken = paramToken || getStoredProfile()?.token || "";
    const userId = activeToken ? userIdFromToken(activeToken) : null;
    if (!activeToken || !userId) {
      const hadLegacyLink = !!params.get("user_id");
      setError(
        hadLegacyLink
          ? "Dashboard links have been upgraded for security — request a fresh one below."
          : "We don't know who you are yet — set up your profile first, or open the dashboard link from your email."
      );
      setErrorKind(hadLegacyLink ? "bad-token" : "no-profile");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError("");
    setRetryHint("");
    fetchDashboardWithRetry(userId, activeToken, () => {
      if (!cancelled) setRetryHint("Waking up the server — this can take up to a minute on our free tier.");
    })
      .then(({ user, jobs }) => {
        if (cancelled) return;
        setUser(user);
        setToken(activeToken);
        setAllJobs(jobs);
        setHideUnknownExp(!!user.hide_unknown_experience);
        // Remember the working token so /dashboard works without the URL param next time.
        saveStoredProfile({ id: user.id, name: user.name || "", token: activeToken });
      })
      .catch((e: any) => {
        if (cancelled) return;
        // A real "not found" from the backend vs. the server just being
        // unreachable get different recovery actions below — Render's free
        // tier restarting mid-request is common enough that "set up your
        // profile again" would be actively wrong advice here.
        if (e instanceof TokenRejectedError) {
          if (!paramToken) clearStoredProfile();
          setErrorKind("bad-token");
        } else {
          setErrorKind(/couldn.t find a profile/i.test(e.message) ? "no-profile" : "load-failed");
        }
        setError(e.message || "Failed to load dashboard.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [paramToken, today, reloadKey]);

  if (loading) {
    return (
      <main className="min-h-screen" style={{ background: "var(--bg)" }}>
        <DashboardSkeleton hint={retryHint} />
      </main>
    );
  }

  if (error || !user) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6" style={{ background: "var(--bg)" }}>
        <Card className="p-8 text-center max-w-md">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full" style={{ background: "#FEF2F2" }}>
            <AlertTriangle size={24} strokeWidth={1.75} style={{ color: "var(--coral)" }} />
          </div>
          <h2 className="text-xl font-bold mb-2" style={{ color: "var(--text)" }}>Couldn&apos;t load your dashboard</h2>
          <p className="text-sm mb-5" style={{ color: "var(--text-muted)" }}>
            {errorKind === "no-profile"
              ? error || "Invalid user ID. Check your link."
              : errorKind === "bad-token"
              ? error || "This link is invalid or has expired."
              : "We couldn't reach the server after a few tries. It may still be waking up — this happens sometimes on our free hosting tier."}
          </p>
          {errorKind === "no-profile" ? (
            <a
              href="/signup"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
              style={{ background: "var(--primary)" }}
            >
              Set up my profile
            </a>
          ) : errorKind === "bad-token" ? (
            <div className="space-y-4">
              <RequestLinkForm />
              <div className="pt-2 border-t text-xs" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                New here or migrated account?{" "}
                <a href="/signup" className="font-semibold underline" style={{ color: "var(--primary)" }}>
                  Set up a new profile
                </a>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold text-white transition hover:opacity-90"
              style={{ background: "var(--primary)" }}
            >
              Try again
            </button>
          )}
        </Card>
      </main>
    );
  }

  const firstName = user.name?.split(" ")[0] || "there";

  // Location filter options come from the jobs actually loaded — no
  // taxonomy call needed, and every option is guaranteed to match something.
  const locationSet = new Set<string>();
  let hasRemote = false;
  for (const j of allJobs) {
    if (j.jobs.is_remote) hasRemote = true;
    const loc = (j.jobs.location || "").trim();
    if (loc && !/^(not specified|remote)$/i.test(loc)) locationSet.add(loc);
  }
  const locationOptions = Array.from(locationSet).sort();
  const matchesLocation = (m: UserJob) =>
    locationFilter === "" ||
    (locationFilter === "__remote__"
      ? m.jobs.is_remote
      : (m.jobs.location || "").trim() === locationFilter);
  // Applying the filter up here means today/ready/history views all
  // respect it (and it composes with the Resumes Ready filter); the
  // applications tracker below deliberately stays unfiltered.
  // The experience toggle hides jobs whose requirement we couldn't read —
  // instant client-side view; the saved preference (persisted below) also
  // narrows future matching + the digest email. A user's own added jobs
  // are never hidden by it (they chose them).
  const passesExperienceFilter = (m: UserJob) =>
    !hideUnknownExp || m.jobs.source === "user_submitted" || experienceKnown(m.jobs);
  const visibleJobs = allJobs.filter((m) => matchesLocation(m) && passesExperienceFilter(m));

  // Jobs the user added themselves (AddJobPanel) get their own section —
  // mixing them into "Today's matches" would present the user's own
  // submission as something we found for them.
  const userAddedJobs = visibleJobs
    .filter((j) => j.jobs.source === "user_submitted")
    .sort((a, b) => (b.digest_date || "").localeCompare(a.digest_date || ""));
  const pipelineJobs = visibleJobs.filter((j) => j.jobs.source !== "user_submitted");

  // "Apply" verdicts first, then worth-a-shot, then unanalyzed, with the
  // recruiter's "skip"s last — real stored signals only (a Fit Check run
  // seconds ago re-sorts on the next refetch, not mid-scroll).
  const verdictRank = (m: UserJob) => {
    const v = (m.recruiter_eval?.verdict || "").toLowerCase();
    return v === "apply" ? 0 : v === "stretch" ? 1 : v === "skip" ? 3 : 2;
  };
  const todayMatches = pipelineJobs
    .filter((j) => j.digest_date === today)
    .sort((a, b) => verdictRank(a) - verdictRank(b) || (b.match_score || 0) - (a.match_score || 0));
  // Save-for-later shortlist — any day's jobs, newest saves first.
  const savedJobs = allJobs
    .filter((m) => m.saved_at)
    .sort((a, b) => (b.saved_at || "").localeCompare(a.saved_at || ""));
  const jobsFound = todayMatches.length;
  // Ready resumes stay useful across days — count (and filter) all of them,
  // not just today's.
  const readyMatches = visibleJobs
    .filter((m) => m.pdf_url)
    .sort((a, b) => (b.match_score || 0) - (a.match_score || 0));
  const resumesReady = readyMatches.length;
  // Applications the user themselves marked (strategy rule: only ever
  // user-asserted progress) — most recently updated first.
  const applications = allJobs
    .filter((m) => m.applied_at || m.status === "applied" || m.application_status)
    .sort((a, b) => (b.applied_at || "").localeCompare(a.applied_at || ""));
  const bestMatch = todayMatches.length ? Math.max(...todayMatches.map((m) => normalizeScorePct(m.match_score))) : 0;

  // Multiple pipeline runs in one day can pile up dozens of "today"
  // matches — show the top few by default, with an explicit expander.
  const TODAY_DISPLAY_CAP = 10;
  const todayDisplayed = showAllToday ? todayMatches : todayMatches.slice(0, TODAY_DISPLAY_CAP);
  // Last day we actually delivered matches — a real, verifiable metric
  // (strategy rule: never display applications/interviews/offers until we
  // can verify them).
  const lastMatchDate = allJobs.reduce<string | null>(
    (latest, j) => (j.digest_date && (!latest || j.digest_date > latest) ? j.digest_date : latest),
    null
  );

  // Previous days' matches, grouped by digest_date descending, capped at
  // the 5 most recent dates to keep the page light. Same JobCard as today
  // (feedback/apply/retry are per-match, so they all keep working).
  const historyByDate = new Map<string, UserJob[]>();
  for (const j of pipelineJobs) {
    if (!j.digest_date || j.digest_date === today) continue;
    const list = historyByDate.get(j.digest_date) || [];
    list.push(j);
    historyByDate.set(j.digest_date, list);
  }
  const historyDates = Array.from(historyByDate.keys()).sort().reverse().slice(0, 5);
  
  const handleLogout = async () => {
    try {
      await fetch(`${API_URL}/api/auth/logout`, { method: "POST", credentials: "include" });
    } catch (e) {
      console.error("Logout error", e);
    }
    // Clear local storage profile
    localStorage.removeItem("copilot_profile");
    window.location.href = "/";
  };

  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const historyLabel = (d: string) =>
    d === yesterday
      ? "Yesterday"
      : new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long" });

  return (
    <main className="min-h-screen" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <nav className="px-6 py-4" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <BrandMark />
          <div className="flex items-center gap-4 text-right">
            <div>
              <div className="text-sm font-medium" style={{ color: "var(--text)" }}>{user.name}</div>
              <div className="text-xs" style={{ color: "var(--text-muted)" }}>{user.email}</div>
            </div>
                        <div style={{ borderLeft: "1px solid var(--border)", height: "24px" }} />
            <button onClick={handleLogout} className="text-sm font-medium hover:underline" style={{ color: "var(--text-muted)" }}>
              Log Out
            </button>
            <ThemeToggle />
          </div>
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-6 py-10">
        {/* Greeting */}
        <div className="mb-8 animate-fade-in">
          <div className="flex items-center gap-2 mb-2">
            <Sun size={18} strokeWidth={1.75} style={{ color: "var(--primary)" }} />
            <span className="text-sm font-medium" style={{ color: "var(--text-muted)" }}>
              {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold" style={{ color: "var(--text)" }}>
            Good morning, <span className="text-gradient">{firstName}</span>
          </h1>
          <p className="mt-2" style={{ color: "var(--text-muted)" }}>
            {jobsFound > 0
              ? `We found ${jobsFound} job${jobsFound > 1 ? "s" : ""} matching your profile today.`
              : "Your matches are being prepared — new jobs arrive every morning."}
          </p>
        </div>

        {/* Stat cards — all real, verifiable numbers */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 animate-fade-in">
          <StatCard icon={Briefcase} label="Jobs Found" value={jobsFound} />
          <StatCard
            icon={FileText}
            label="Resumes Ready"
            value={resumesReady}
            onClick={resumesReady > 0 ? () => setShowOnlyReady((v) => !v) : undefined}
            active={showOnlyReady}
          />
          <StatCard icon={Target} label="Best Match" value={`${bestMatch}%`} />
          <Card className="p-5">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles size={18} strokeWidth={1.75} style={{ color: "var(--primary)" }} />
              <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Profile Strength</span>
            </div>
            <div className="flex items-baseline justify-between gap-2 mb-3">
              <div className="text-2xl font-extrabold" style={{ color: "var(--text)" }}>
                {user.profile_strength ?? 0}%
              </div>
              {(user.profile_strength ?? 0) < 100 && (
                <a
                  href={`/profile?t=${encodeURIComponent(token)}`}
                  className="text-xs font-medium hover:underline"
                  style={{ color: "var(--primary)" }}
                >
                  Improve
                </a>
              )}
            </div>
            <DownloadPlainResumeButton userId={user.id} token={token} />
          </Card>
        </div>

        {/* Delivery status + digest-time picker together at the TOP — the
            picker was previously buried below every job card, so users only
            discovered their delivery time after scrolling the whole page. */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-10 animate-fade-in">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md shrink-0" style={{ background: "var(--surface-muted)" }}>
                <Clock size={18} strokeWidth={1.75} style={{ color: "var(--text-muted)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                  {lastMatchDate ? `Last matches delivered ${lastMatchDate === today ? "today" : `on ${lastMatchDate}`}` : "No matches delivered yet"}
                </div>
                <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {allJobs.length > 0
                    ? `${allJobs.length} match${allJobs.length > 1 ? "es" : ""} delivered in total`
                    : "Matching runs after signup and every morning after that"}
                </div>
              </div>
            </div>
          </Card>
          <DigestTimePicker userId={user.id} token={token} currentTime={user.preferred_digest_time} />
        </div>

        {/* Fit Check intake — bring a job from anywhere, get the recruiter's
            verdict before spending a resume generation on it. */}
        <AddJobPanel userId={user.id} token={token} />

        {/* What the Fit Checks keep flagging — aggregated from stored evals,
            zero AI cost. Renders only once there's enough data to be honest. */}
        <SkillGapInsights jobs={allJobs} token={token} />

        {/* One-time location filter — narrows the view only, never the
            saved preferences. Options come from the loaded jobs, so it
            only appears once there's something to filter. */}
        {(locationOptions.length > 0 || hasRemote) && allJobs.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 mb-6 animate-fade-in">
            <MapPin size={16} strokeWidth={1.75} style={{ color: "var(--text-muted)" }} />
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="px-3 py-2 rounded-md text-sm"
              style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)" }}
              aria-label="Filter matches by location"
            >
              <option value="">All locations</option>
              {hasRemote && <option value="__remote__">Remote</option>}
              {locationOptions.map((loc) => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
            {locationFilter && (
              <button
                type="button"
                onClick={() => setLocationFilter("")}
                className="text-sm font-medium hover:underline"
                style={{ color: "var(--primary)" }}
              >
                Clear
              </button>
            )}
            {locationFilter && (
              <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                Showing {visibleJobs.length} of {allJobs.length} matches
              </span>
            )}
          </div>
        )}

        {/* "Only jobs I clearly qualify for" — hides postings whose
            experience requirement we couldn't read. Off by default; the
            saved preference also narrows future matching + the digest. */}
        {allJobs.length > 0 && (
          <label className="flex items-center gap-2 mb-6 cursor-pointer select-none" style={{ color: "var(--text-muted)" }}>
            <input
              type="checkbox"
              checked={hideUnknownExp}
              onChange={(e) => {
                const next = e.target.checked;
                setHideUnknownExp(next);
                // Persist so future matching + the digest honor it too.
                fetch(`${API_URL}/api/users/${user.id}/preferences?t=${encodeURIComponent(token)}`, { credentials: "include",
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ hide_unknown_experience: next }),
                }).catch(() => { /* view filter already applied; retry on next toggle */ });
              }}
            />
            <span className="text-sm">Only show jobs that state an experience requirement I qualify for</span>
          </label>
        )}

        {showOnlyReady ? (
          <>
            {/* Filtered view: only matches with a finished tailored resume */}
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>
                Resumes ready ({resumesReady})
              </h2>
              <button
                type="button"
                onClick={() => setShowOnlyReady(false)}
                className="text-sm font-medium hover:underline"
                style={{ color: "var(--primary)" }}
              >
                Show all matches
              </button>
            </div>
            <div className="space-y-4">
              {readyMatches.map((m, i) => <JobCard key={m.id} match={m} index={i} userId={user.id} token={token} />)}
            </div>
          </>
        ) : (
          <>
            {/* Saved for later — the user's shortlist, any day's jobs. */}
            {savedJobs.length > 0 && (
              <div className="mb-10">
                <h2 className="text-lg font-semibold mb-1" style={{ color: "var(--text)" }}>Saved for later</h2>
                <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
                  Jobs you shortlisted — with your notes, so future-you remembers why.
                </p>
                <Card className="p-0 overflow-hidden">
                  {savedJobs.map((m, i) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                      style={i > 0 ? { borderTop: "1px solid var(--border)" } : undefined}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate" style={{ color: "var(--text)" }}>{m.jobs.title}</p>
                        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>{m.jobs.company}</p>
                        {m.user_notes && (
                          <p className="text-xs mt-1 truncate italic" style={{ color: "var(--text-muted)" }}>
                            “{m.user_notes}”
                          </p>
                        )}
                      </div>
                      <SaveButton userId={user.id} token={token} match={m} compact />
                    </div>
                  ))}
                </Card>
              </div>
            )}

            {/* Jobs the user brought themselves — their own section, never
                presented as something we found for them. */}
            {userAddedJobs.length > 0 && (
              <div className="mb-10">
                <h2 className="text-lg font-semibold mb-1" style={{ color: "var(--text)" }}>Jobs you added</h2>
                <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
                  Postings you brought in yourself, with the AI recruiter&apos;s take on each.
                </p>
                <div className="space-y-4">
                  {userAddedJobs.map((m, i) => (
                    <JobCard key={m.id} match={m} index={i} userId={user.id} token={token} />
                  ))}
                </div>
              </div>
            )}

            {/* Today's jobs */}
            <h2 className="text-lg font-semibold mb-4" style={{ color: "var(--text)" }}>Today&apos;s matches</h2>
            {todayMatches.length > 0 ? (
              <div className="space-y-4">
                {todayDisplayed.map((m, i) => <JobCard key={m.id} match={m} index={i} userId={user.id} token={token} />)}
                {todayMatches.length > TODAY_DISPLAY_CAP && (
                  <button
                    type="button"
                    onClick={() => setShowAllToday((v) => !v)}
                    className="w-full py-3 rounded-lg text-sm font-medium border transition-colors hover:border-[var(--primary)]"
                    style={{ borderColor: "var(--border)", color: "var(--primary)" }}
                  >
                    {showAllToday
                      ? "Show fewer"
                      : `Show all ${todayMatches.length} matches from today`}
                  </button>
                )}
              </div>
            ) : locationFilter ? (
              // Filter emptied the list — say so instead of implying no
              // matches exist at all.
              <p className="text-sm mb-2" style={{ color: "var(--text-muted)" }}>
                No matches for this location today — clear the filter to see everything.
              </p>
            ) : historyDates.length > 0 ? (
              // No new matches today but there's history below — a slim note
              // beats a big empty card that pushes real content off-screen.
              <p className="text-sm mb-2" style={{ color: "var(--text-muted)" }}>
                No new matches yet today — new jobs arrive every morning. Your earlier matches are below.
              </p>
            ) : (
              <Card>
                <EmptyState
                  icon={Clock}
                  title="No matches yet today"
                  description="Your first matches are usually ready within a few minutes of signing up — try refreshing. After that, new matches arrive every morning."
                />
              </Card>
            )}

            {/* Your applications — user-asserted progress tracker */}
            {applications.length > 0 && (
              <div className="mt-10">
                <h2 className="text-lg font-semibold mb-1" style={{ color: "var(--text)" }}>Your applications</h2>
                <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
                  Jobs you marked as applied — update the status as things move.
                </p>
                <Card className="p-0 overflow-hidden">
                  {applications.map((m, i) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                      style={i > 0 ? { borderTop: "1px solid var(--border)" } : undefined}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate" style={{ color: "var(--text)" }}>{m.jobs.title}</p>
                        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
                          {m.jobs.company}
                          {m.applied_at && ` · marked applied ${new Date(m.applied_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                        </p>
                        {/* The application's story — every chip is a real stored
                            step (Fit Check verdict, generated documents). */}
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {(() => {
                            const vs = VERDICT_STYLES[(m.recruiter_eval?.verdict || "").toLowerCase()];
                            return vs ? (
                              <span className="px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: vs.bg, color: vs.color, border: `1px solid ${vs.border}` }}>
                                Fit Check: {(m.recruiter_eval!.verdict || "").toLowerCase() === "apply" ? "Apply" : (m.recruiter_eval!.verdict || "").toLowerCase() === "stretch" ? "Worth a shot" : "Not recommended"}
                              </span>
                            ) : null;
                          })()}
                          {m.has_optimized_resume && (
                            <span className="px-2 py-0.5 rounded-full text-xs" style={{ background: "var(--surface-muted)", color: "var(--text-muted)", border: "1px solid var(--border)" }}>
                              Resume ✓
                            </span>
                          )}
                          {m.has_cover_letter && (
                            <span className="px-2 py-0.5 rounded-full text-xs" style={{ background: "var(--surface-muted)", color: "var(--text-muted)", border: "1px solid var(--border)" }}>
                              Letter ✓
                            </span>
                          )}
                        </div>
                      </div>
                      <ApplicationStatusSelect userId={user.id} token={token} match={m} />
                    </div>
                  ))}
                </Card>
              </div>
            )}

            {/* Previous days, one section per date, most recent first */}
            {historyDates.map((d) => (
              <div key={d} className="mt-10">
                <h2 className="text-lg font-semibold mb-4" style={{ color: "var(--text)" }}>{historyLabel(d)}</h2>
                <div className="space-y-4">
                  {(historyByDate.get(d) || []).map((m, i) => (
                    <JobCard key={m.id} match={m} index={i} userId={user.id} token={token} />
                  ))}
                </div>
              </div>
            ))}
          </>
        )}

        <div className="mt-12">
          <InviteCard userId={user.id} />
        </div>

        <div className="mt-12 text-center text-sm" style={{ color: "var(--text-muted)" }}>
          <p>New matches every morning · Powered by <a href="https://dctwu.com" target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: "var(--text)" }}>dctwu.com</a></p>
          <p className="mt-1">
            Questions?{" "}
            <a href="mailto:gargey@dctwu.com" className="hover:underline" style={{ color: "var(--primary)" }}>
              gargey@dctwu.com
            </a>
          </p>
          <AiDisclosure />
        </div>
      </div>
    </main>
  );
}

export default function DashboardClient() {
  return (
    <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
      <DashboardContent />
    </Suspense>
  );
}
