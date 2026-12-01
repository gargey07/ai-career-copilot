"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ShieldCheck,
  Users,
  Briefcase,
  Gauge,
  Send,
  RefreshCw,
  Play,
  AlertTriangle,
  FileText,
  KeyRound,
  MousePointerClick,
  Trash2,
  Mail,
  LogOut,
  Home,
  LayoutDashboard,
  Search,
  Target as TargetIconFallback,
  type LucideIcon,
} from "lucide-react";
import { API_URL } from "@/lib/api";
import { BrandMark } from "@/components/BrandMark";
import { Card, SectionCard } from "@/components/ui/Card";
import { GlassIcon, type GlassTone } from "@/components/ui/GlassIcon";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";

// ── Types (mirror GET /api/admin/overview) ─────────────────────────────────────
interface ApiUsageRow {
  service: string;
  label: string;
  limit: number; // 0 = uncapped
  used: number;
  failed?: number; // AI-waterfall failure count for this provider today
  key_configured?: boolean; // present only for key-gated services — omitted means "not applicable"
  key_length?: number; // validated (post-strip) length the app actually uses
  raw_env_length?: number | null; // raw os.environ length; null = variable not present on this container at all
}
interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  // Non-null when the stored address looks undeliverable (typo'd domain
  // like gmial.com) — every send to it bounces, but email_logs shows
  // 'sent' because Gmail bounces asynchronously. Fix or delete the user.
  email_suspect?: string | null;
  joined_at: string | null;
  job_category: string;
  experience_level: string;
  is_active: boolean;
  has_resume: boolean;
  dashboard_token?: string;
  resume_quota_override?: number | null;
  job_count_override?: number | null;
  override_expires_at?: string | null;
  matches_total: number;
  matches_today: number;
  resumes_ready: number;
  applied: number;
  interviewing: number;
  offered: number;
  last_digest_date: string | null;
}
interface PoolJob {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  source: string | null;
  search_category?: string | null;
  collected_at: string | null;
  source_url: string | null;
}
interface Funnel {
  signup_started: number;
  profile_review_reached: number;
  signup_completed: number;
}
interface EmailLogRow {
  user_email: string;
  type: string;
  status: string;
  subject: string | null;
  provider: string | null;
  error_message: string | null;
  sent_at: string | null;
}
interface PdfEngineDiagnostic {
  configured: string;
  raw_env_length: number | null;
}
interface Overview {
  generated_at: string;
  usage_date: string;
  totals: { users: number; active_users: number; jobs_in_pool: number; matches_delivered: number; apply_clicks: number };
  funnel: Funnel;
  api_usage: ApiUsageRow[];
  pdf_engine?: PdfEngineDiagnostic;
  users: AdminUserRow[];
  email_history?: EmailLogRow[];
}

const TOKEN_KEY = "acc:admin_token";

// ── Small pieces ───────────────────────────────────────────────────────────────
function StatCard({ icon: Icon, label, value, tone = "amber" }: { icon: LucideIcon; label: string; value: string | number; tone?: GlassTone }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2.5 mb-2.5">
        <GlassIcon icon={Icon} tone={tone} size="sm" />
        <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{label}</span>
      </div>
      <div className="text-2xl font-extrabold tabular-nums" style={{ color: "var(--text)" }}>{value}</div>
    </Card>
  );
}

// Two-click confirm (click once to arm, click again within a few seconds
// to actually delete) — avoids a native browser confirm() dialog while
// still making a destructive action require deliberate intent. Mainly
// for cleaning up test/dummy accounts created while trying the product.
function DeleteUserButton({ token, userId, email, onDeleted }: { token: string; userId: string; email: string; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  const handleClick = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/users/${userId}?token=${encodeURIComponent(token)}`, { method: "DELETE" });
      if (res.ok) onDeleted();
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={deleting}
      title={confirming ? `Click again to permanently delete ${email}` : `Delete ${email}`}
      className="inline-flex items-center gap-1 text-xs font-medium hover:underline disabled:opacity-60"
      style={{ color: confirming ? "var(--coral)" : "var(--text-muted)" }}
    >
      <Trash2 size={12} strokeWidth={2} />
      {deleting ? "Deleting…" : confirming ? "Confirm delete?" : "Delete"}
    </button>
  );
}

// Fetch + match + generate for ONE user on demand — the fix for a person
// stuck at zero jobs (first user in a never-fetched category) — plus a
// read-only funnel that says exactly where their jobs die.
interface MatchFunnel {
  user: { job_category: string; experience_level: string; preferred_locations: string[]; has_resume_text: boolean };
  funnel: { jobs_stored_for_category_tag: number; recent_pool_scanned: number; passed_category_gate: number; passed_experience_gate: number };
  sample_surviving_titles: string[];
  diagnosis: string;
}

function RematchButton({ token, userId }: { token: string; userId: string }) {
  const [state, setState] = useState<"idle" | "running" | "started">("idle");
  const [funnel, setFunnel] = useState<MatchFunnel | null>(null);
  const [checking, setChecking] = useState(false);

  const run = async () => {
    setState("running");
    try {
      const res = await fetch(`${API_URL}/api/admin/users/${userId}/rematch?token=${encodeURIComponent(token)}`, { method: "POST" });
      setState(res.ok ? "started" : "idle");
      if (res.ok) setTimeout(() => setState("idle"), 30000);
    } catch {
      setState("idle");
    }
  };

  const diagnose = async () => {
    setChecking(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/users/${userId}/match-funnel?token=${encodeURIComponent(token)}`);
      setFunnel(res.ok ? await res.json() : null);
    } finally {
      setChecking(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={state !== "idle"}
          title="Fetch jobs for this user's category + city, match them, and generate resumes now"
          className="inline-flex items-center gap-1 text-xs font-medium hover:underline disabled:opacity-60"
          style={{ color: "var(--primary)" }}
        >
          <RefreshCw size={12} strokeWidth={2} className={state === "running" ? "animate-spin" : ""} />
          {state === "running" ? "Starting…" : state === "started" ? "Fetching… (refresh in ~30s)" : "Fetch & match now"}
        </button>
        <button
          type="button"
          onClick={diagnose}
          disabled={checking}
          title="Read-only: shows how many jobs survive each matching gate for this user"
          className="text-xs font-medium hover:underline disabled:opacity-60"
          style={{ color: "var(--text-muted)" }}
        >
          {checking ? "Checking…" : "Why no jobs?"}
        </button>
      </span>
      {funnel && (
        <div className="text-xs p-2 rounded-md max-w-md" style={{ background: "var(--surface-muted)", color: "var(--text-muted)" }}>
          <div style={{ color: "var(--text)" }}>
            {funnel.user.job_category} · {funnel.user.experience_level} · {funnel.user.preferred_locations.join(", ") || "no location"}
          </div>
          <div className="mt-1">
            Stored for category: <strong>{funnel.funnel.jobs_stored_for_category_tag}</strong> ·
            pass category gate: <strong>{funnel.funnel.passed_category_gate}</strong> ·
            pass experience gate: <strong>{funnel.funnel.passed_experience_gate}</strong>
          </div>
          {funnel.sample_surviving_titles.length > 0 && (
            <div className="mt-1 truncate">e.g. {funnel.sample_surviving_titles.slice(0, 3).join(" · ")}</div>
          )}
          <div className="mt-1" style={{ color: "#B45309" }}>{funnel.diagnosis}</div>
        </div>
      )}
    </span>
  );
}

// T-023: per-user limit overrides — blank = use the global default.
// Saves on Enter/blur only when a value actually changed.
function OverridesEditor({ token, user, onSaved }: { token: string; user: AdminUserRow; onSaved: () => void }) {
  const [resumeQuota, setResumeQuota] = useState(user.resume_quota_override?.toString() ?? "");
  const [jobCount, setJobCount] = useState(user.job_count_override?.toString() ?? "");
  const [expires, setExpires] = useState((user.override_expires_at ?? "").slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // "You typed 100, the server stored 50" must never be silent — the
  // backend clamps to its configured ceilings and echoes them back.
  const [notice, setNotice] = useState<string | null>(null);

  const dirty =
    resumeQuota !== (user.resume_quota_override?.toString() ?? "") ||
    jobCount !== (user.job_count_override?.toString() ?? "") ||
    expires !== (user.override_expires_at ?? "").slice(0, 10);

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const requestedResume = resumeQuota.trim() === "" ? null : Number(resumeQuota);
    const requestedJobs = jobCount.trim() === "" ? null : Number(jobCount);
    try {
      const res = await fetch(`${API_URL}/api/admin/users/${user.id}/overrides?token=${encodeURIComponent(token)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resume_quota_override: requestedResume,
          job_count_override: requestedJobs,
          override_expires_at: expires.trim() === "" ? null : expires,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({} as any));
        const storedResume = data.resume_quota_override ?? null;
        const storedJobs = data.job_count_override ?? null;
        const caps = data.caps || {};
        const clamped: string[] = [];
        if (requestedResume != null && storedResume != null && storedResume < requestedResume) {
          clamped.push(`resumes max is ${caps.resume_quota ?? storedResume}/day — saved ${storedResume}`);
        }
        if (requestedJobs != null && storedJobs != null && storedJobs < requestedJobs) {
          clamped.push(`jobs max is ${caps.job_count ?? storedJobs}/day — saved ${storedJobs}`);
        }
        // Reflect what the server actually stored, so the inputs never
        // show a number that isn't real.
        setResumeQuota(storedResume?.toString() ?? "");
        setJobCount(storedJobs?.toString() ?? "");
        setNotice(clamped.length ? clamped.join("; ") : null);
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "w-12 px-1.5 py-1 rounded text-xs text-center outline-none focus:border-[var(--primary)]";
  const inputStyle = { border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" };
  return (
    <div className="flex items-center gap-1.5" title="Per-user limits — resumes/day and jobs/day. Blank = default.">
      <input
        value={resumeQuota}
        onChange={(e) => setResumeQuota(e.target.value.replace(/[^0-9]/g, ""))}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        placeholder="AI"
        className={inputCls}
        style={inputStyle}
        aria-label="Resume quota override"
      />
      <input
        value={jobCount}
        onChange={(e) => setJobCount(e.target.value.replace(/[^0-9]/g, ""))}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        placeholder="jobs"
        className={inputCls}
        style={inputStyle}
        aria-label="Job count override"
      />
      <input
        type="date"
        value={expires}
        onChange={(e) => setExpires(e.target.value)}
        onBlur={save}
        className="px-1.5 py-1 rounded text-xs outline-none focus:border-[var(--primary)]"
        style={{ ...inputStyle, width: 118 }}
        aria-label="Override expiry date"
        title="Overrides auto-clear after this date. Blank = no expiry."
      />
      {saved && <span className="text-xs" style={{ color: "var(--success)" }}>✓</span>}
      {notice && (
        <span className="text-xs" style={{ color: "#B45309" }} title="The server enforces a ceiling on overrides — raise it via the RESUME_OVERRIDE_MAX / JOB_OVERRIDE_MAX env vars in Coolify.">
          {notice}
        </span>
      )}
    </div>
  );
}

// T-023: search the shared jobs pool by title — the QA tool for
// "does category X actually return good jobs?"
// "Why did fetching find nothing for this category?" — live Adzuna probe
// per pipeline query, showing raw results vs title-filter survivors, so
// zero-jobs mysteries (first HR user, obscure city) get answered by a
// click instead of a support conversation.
interface TestFetchRow {
  query: string;
  adzuna_raw: number | null;
  passed_title_filter: number | null;
  sample_raw_titles: string[];
  sample_passing_titles: string[];
  error: string | null;
}
interface TestFetchResult {
  category: string;
  queries_used: string[];
  resolved_location: { raw?: string; country_code?: string | null; city?: string | null } | null;
  adzuna_country: string;
  adzuna_where: string | null;
  results: TestFetchRow[];
  jobs_stored_for_category: number | null;
}

function TestFetchPanel({ token }: { token: string }) {
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [result, setResult] = useState<TestFetchResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!category.trim() || running) return;
    setRunning(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch(
        `${API_URL}/api/admin/test-fetch?token=${encodeURIComponent(token)}&category=${encodeURIComponent(category.trim())}&location=${encodeURIComponent(location.trim())}`
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) setResult(data);
      else setError(data.detail || "Test failed — try again.");
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <input
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
          placeholder="Category, e.g. hr_recruiter"
          className="flex-1 min-w-[180px] px-3 py-2 rounded-md text-sm outline-none focus:border-[var(--primary)]"
          style={{ border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}
        />
        <input
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
          placeholder="City (optional)"
          className="w-40 px-3 py-2 rounded-md text-sm outline-none focus:border-[var(--primary)]"
          style={{ border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}
        />
        <Button variant="secondary" onClick={run} disabled={running || !category.trim()}>
          {running ? "Testing…" : "Test fetch"}
        </Button>
      </div>
      {error && <p className="text-sm mb-2" style={{ color: "var(--coral)" }}>{error}</p>}
      {result && (
        <div className="space-y-3">
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Searching Adzuna {result.adzuna_country.toUpperCase()}
            {result.adzuna_where ? ` · ${result.adzuna_where}` : " · country-wide"}
            {result.jobs_stored_for_category != null && ` — ${result.jobs_stored_for_category} job(s) already stored for "${result.category}"`}
          </p>
          {result.results.map((r) => (
            <div key={r.query} className="p-3 rounded-md" style={{ background: "var(--surface-muted)" }}>
              <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>“{r.query}”</p>
              {r.error ? (
                <p className="text-xs mt-1" style={{ color: "#B91C1C" }}>{r.error}</p>
              ) : (
                <>
                  <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                    Adzuna returned <strong>{r.adzuna_raw}</strong> · survived our title filter: <strong>{r.passed_title_filter}</strong>
                  </p>
                  {(r.sample_passing_titles.length > 0 ? r.sample_passing_titles : r.sample_raw_titles).length > 0 && (
                    <p className="text-xs mt-1 truncate" style={{ color: "var(--text-muted)" }}>
                      e.g. {(r.sample_passing_titles.length > 0 ? r.sample_passing_titles : r.sample_raw_titles).slice(0, 3).join(" · ")}
                    </p>
                  )}
                  {r.adzuna_raw === 0 && (
                    <p className="text-xs mt-1" style={{ color: "#B45309" }}>
                      Adzuna itself has nothing for this search{result.adzuna_where ? ` in ${result.adzuna_where} — try without a city` : ""}.
                    </p>
                  )}
                  {(r.adzuna_raw ?? 0) > 0 && r.passed_title_filter === 0 && (
                    <p className="text-xs mt-1" style={{ color: "#B45309" }}>
                      Adzuna HAS results but our title filter rejected all of them — report this combination.
                    </p>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function JobsPoolSearch({ token }: { token: string }) {
  const [q, setQ] = useState("");
  const [jobs, setJobs] = useState<PoolJob[] | null>(null);
  const [searching, setSearching] = useState(false);

  const search = async () => {
    setSearching(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/jobs?token=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs || []);
      }
    } finally {
      setSearching(false);
    }
  };

  return (
    <div>
      <div className="flex gap-2 mb-4">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && search()}
          placeholder="Search job titles… (empty = newest 50)"
          className="flex-1 px-3 py-2 rounded-md text-sm outline-none focus:border-[var(--primary)]"
          style={{ border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}
        />
        <Button variant="secondary" onClick={search} disabled={searching}>
          {searching ? "Searching…" : "Search"}
        </Button>
      </div>
      {jobs !== null && (
        jobs.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>No jobs matched that title.</p>
        ) : (
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm" style={{ minWidth: 700 }}>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
                  <th className="px-2 py-2 font-semibold">Title</th>
                  <th className="px-2 py-2 font-semibold">Company</th>
                  <th className="px-2 py-2 font-semibold">Category</th>
                  <th className="px-2 py-2 font-semibold">Source</th>
                  <th className="px-2 py-2 font-semibold">Collected</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} style={{ borderTop: "1px solid var(--border)" }}>
                    <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text)" }}>
                      {j.source_url ? (
                        <a href={j.source_url} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: "var(--primary)" }}>
                          {j.title}
                        </a>
                      ) : j.title}
                    </td>
                    <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>{j.company || "—"}</td>
                    <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>{(j.search_category || "—").replace(/_/g, " ")}</td>
                    <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>{j.source || "—"}</td>
                    <td className="px-2 py-2.5 text-xs whitespace-nowrap" style={{ color: "var(--text-muted)" }}>
                      {j.collected_at ? new Date(j.collected_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

function FunnelBar({ funnel }: { funnel: Funnel }) {
  const stages: { key: keyof Funnel; label: string }[] = [
    { key: "signup_started", label: "Started signup" },
    { key: "profile_review_reached", label: "Reached review" },
    { key: "signup_completed", label: "Completed" },
  ];
  const base = funnel.signup_started || 0;

  if (base === 0) {
    return (
      <p className="text-sm" style={{ color: "var(--text-muted)" }}>
        No signup attempts logged yet — this fills in as new visitors reach /signup.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {stages.map((s) => {
        const count = funnel[s.key] || 0;
        const pct = Math.round((count / base) * 100);
        return (
          <div key={s.key}>
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-sm font-medium" style={{ color: "var(--text)" }}>{s.label}</span>
              <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>{count} ({pct}%)</span>
            </div>
            <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-muted)" }}>
              <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: "var(--primary)" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── PDF failures — the diagnostic behind every "resume shows Retry, does
// nothing" report. Lazy-loaded on demand (not part of the overview) since
// it's an occasional debugging tool, not something needed on every load.
interface PdfFailureRow {
  match_id: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  error: string | null;
  updated_at: string | null;
}

function PdfFailuresPanel({ token, pdfEngine }: { token: string; pdfEngine?: PdfEngineDiagnostic }) {
  const [rows, setRows] = useState<PdfFailureRow[] | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/pdf-failures?token=${encodeURIComponent(token)}`);
      const data = await res.json();
      setRows(res.ok ? data.failures : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SectionCard
      icon={AlertTriangle}
      title="Recent PDF failures"
      action={
        <Button variant="secondary" onClick={load} disabled={loading}>
          <RefreshCw size={15} strokeWidth={1.75} className={loading ? "animate-spin" : ""} />
          {loading ? "Checking…" : rows === null ? "Check now" : "Refresh"}
        </Button>
      }
    >
      <PdfEngineBadge diagnostic={pdfEngine} />
      {rows === null ? (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Click &quot;Check now&quot; to pull the most recent pdf_failed matches and their stored error text —
          the exact reason resumes are stuck, no Supabase access needed.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title="No recent PDF failures" description="Every recent resume rendered successfully." />
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.match_id} className="p-3 rounded-md" style={{ background: "var(--surface-muted)" }}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium" style={{ color: "var(--text)" }}>
                  {r.user_name || r.user_email || r.user_id}
                </span>
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {r.updated_at ? new Date(r.updated_at).toLocaleString("en-IN") : ""}
                </span>
              </div>
              <p className="text-xs mt-1 font-mono break-words" style={{ color: "var(--coral)" }}>
                {r.error || "(no error text stored)"}
              </p>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

// ── Suspect emails — definitive, standalone scan ────────────────────────────
// The users table on /overview already annotates rows with email_suspect,
// but that's one field buried in a big payload — easy to miss if the
// table is scrolled, or if the client is running a build from before that
// field existed. This is a dedicated, unambiguous answer: every stored
// email, checked fresh, right now, independent of anything else on screen.
interface SuspectEmailRow {
  user_id: string;
  name: string;
  email: string | null;
  is_active: boolean;
  created_at: string | null;
  problem: string;
}

function SuspectEmailsPanel({ token }: { token: string }) {
  const [rows, setRows] = useState<SuspectEmailRow[] | null>(null);
  const [scanned, setScanned] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/admin/suspect-emails?token=${encodeURIComponent(token)}`);
      const data = await res.json();
      setRows(res.ok ? data.flagged : []);
      setScanned(res.ok ? data.scanned : null);
    } catch {
      setRows([]);
      setScanned(null);
    } finally {
      setLoading(false);
    }
  };

  const deleteUser = async (userId: string) => {
    setBusyId(userId);
    try {
      const res = await fetch(`${API_URL}/api/admin/users/${userId}?token=${encodeURIComponent(token)}`, { method: "DELETE" });
      if (res.ok) setRows((r) => (r || []).filter((row) => row.user_id !== userId));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SectionCard
      icon={AlertTriangle}
      title="Suspect emails"
      action={
        <Button variant="secondary" onClick={load} disabled={loading}>
          <RefreshCw size={15} strokeWidth={1.75} className={loading ? "animate-spin" : ""} />
          {loading ? "Scanning…" : rows === null ? "Scan now" : "Rescan"}
        </Button>
      }
    >
      {rows === null ? (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Click &quot;Scan now&quot; to check EVERY stored user email against known typo domains
          (gmial.com, gamil.com, hotmial.com, ...) — the definitive answer to whether a bad
          address exists anywhere, independent of table scrolling or a stale page.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Mail}
          title="No suspect emails found"
          description={scanned != null ? `Checked all ${scanned} stored user email(s) — none look undeliverable.` : "None found."}
        />
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.user_id} className="p-3 rounded-md" style={{ background: "var(--surface-muted)" }}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-sm font-medium" style={{ color: "var(--text)" }}>{r.name}</span>
                  <p className="text-xs mt-0.5 font-mono" style={{ color: "var(--text)" }}>{r.email}</p>
                  <p className="text-xs mt-1" style={{ color: "#B91C1C" }}>{r.problem}</p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteUser(r.user_id)}
                  disabled={busyId === r.user_id}
                  className="inline-flex items-center gap-1 text-xs font-medium hover:underline disabled:opacity-60 shrink-0"
                  style={{ color: "var(--coral)" }}
                >
                  <Trash2 size={12} strokeWidth={2} />
                  {busyId === r.user_id ? "Deleting…" : "Delete"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

// The exact diagnostic behind "PDF_ENGINE isn't set / got dropped in a
// migration" — same raw-vs-configured distinction as the API-key checks,
// surfaced at a glance instead of requiring a SQL query or log access.
function PdfEngineBadge({ diagnostic }: { diagnostic?: PdfEngineDiagnostic }) {
  if (!diagnostic) return null;
  const isHealthy = diagnostic.configured === "fpdf2" || diagnostic.configured === "weasyprint";
  const style = isHealthy
    ? { bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" }
    : { bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" };
  return (
    <div className="flex items-center gap-2 mb-4 text-xs">
      <span className="px-2 py-0.5 rounded-full font-semibold" style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>
        PDF engine: {diagnostic.configured}
      </span>
      <span style={{ color: "var(--text-muted)" }}>
        {diagnostic.configured === "fpdf2"
          ? "Serverless pure-Python PDF engine active (no OS libraries required)."
          : isHealthy
            ? "WeasyPrint PDF engine active."
            : "Unsupported PDF engine configured."}
      </span>
    </div>
  );
}

function UsageBar({ row }: { row: ApiUsageRow }) {
  const capped = row.limit > 0;
  const pct = capped ? Math.min(100, Math.round((row.used / row.limit) * 100)) : 0;
  const barColor = pct >= 90 ? "var(--coral)" : pct >= 70 ? "var(--accent)" : "var(--success)";
  // A flat 0 usage with no failures is ambiguous — "not needed yet" and
  // "key missing" look identical. Only worth flagging when it's actually
  // suspicious: zero usage, key-gated, and the key genuinely isn't set.
  const keyMissing = row.key_configured === false && row.used === 0;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-sm font-medium" style={{ color: "var(--text)" }}>{row.label}</span>
        <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
          {capped ? `${row.used} / ${row.limit} today` : `${row.used} today · no cap`}
          {(row.failed ?? 0) > 0 && (
            <span style={{ color: "var(--coral)" }}>{` · ${row.failed} failed`}</span>
          )}
          {keyMissing && (
            <span style={{ color: "var(--coral)" }}>
              {row.raw_env_length == null
                ? " · variable not present on this server at all — check the name in Coolify"
                : row.raw_env_length === 0
                ? " · variable is present but saved empty"
                : ` · variable has ${row.raw_env_length} char(s) but got stripped to 0 — likely just quotes/whitespace was pasted`}
            </span>
          )}
        </span>
      </div>
      <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-muted)" }}>
        {capped && (
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${pct}%`, background: barColor }}
          />
        )}
      </div>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
      </div>
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────
export default function AdminClient() {
  const [token, setToken] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pipelineMsg, setPipelineMsg] = useState("");
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const [activeTab, setActiveTab] = useState<"overview" | "users" | "jobs" | "system">("overview");

  const signOut = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setOverview(null);
    setError("");
  };

  const load = useCallback(async (adminToken: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/admin/overview?token=${encodeURIComponent(adminToken)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (res.status === 403) sessionStorage.removeItem(TOKEN_KEY);
        throw new Error(body.detail || "Couldn't load the overview.");
      }
      setOverview(await res.json());
      setToken(adminToken);
      sessionStorage.setItem(TOKEN_KEY, adminToken);
    } catch (e: any) {
      setError(e.message || "Couldn't load the overview.");
      setOverview(null);
      setToken("");
    } finally {
      setLoading(false);
    }
  }, []);

  // Re-use the token from this browser session so a refresh doesn't log you out.
  useEffect(() => {
    const saved = sessionStorage.getItem(TOKEN_KEY);
    if (saved) load(saved);
  }, [load]);

  // Shared by "Run pipeline now" and the two backfill triggers below — all
  // three are the same shape (POST, background job, one status message).
  const runAdminAction = async (endpoint: string, fallbackMsg: string) => {
    setPipelineRunning(true);
    setPipelineMsg("");
    try {
      const res = await fetch(`${API_URL}/api/admin/${endpoint}?token=${encodeURIComponent(token)}`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || fallbackMsg);
      setPipelineMsg(body.message || "Started.");
    } catch (e: any) {
      setPipelineMsg(e.message || fallbackMsg);
    } finally {
      setPipelineRunning(false);
    }
  };
  const runPipeline = () => runAdminAction("run-pipeline", "Couldn't start the pipeline.");
  const backfillExperience = () => runAdminAction("backfill-experience", "Couldn't start the experience backfill.");
  const backfillSeniority = () => runAdminAction("backfill-seniority", "Couldn't start the seniority backfill.");
  const classifyExperienceAi = () => runAdminAction("classify-experience-ai", "Couldn't start the AI classification.");

  // "Why does this provider show used == failed?" — fires one tiny call
  // at every configured provider and shows each one's real error text
  // (401 / 404 model-not-found / 429 quota), no server-log access needed.
  const [probeResults, setProbeResults] = useState<{ provider: string; ok: boolean; detail: string }[] | null>(null);
  const [probing, setProbing] = useState(false);
  const probeProviders = async () => {
    setProbing(true);
    setProbeResults(null);
    try {
      const res = await fetch(`${API_URL}/api/admin/test-ai-providers?token=${encodeURIComponent(token)}`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || "Couldn't test the providers.");
      setProbeResults(body.results || []);
    } catch (e: any) {
      setProbeResults([{ provider: "error", ok: false, detail: e.message || "Couldn't test the providers." }]);
    } finally {
      setProbing(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim() || !passwordInput) return;
    setSigningIn(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailInput.trim(), password: passwordInput }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.token) {
        throw new Error(body.detail || "Invalid email or password.");
      }
      await load(body.token);
    } catch (err: any) {
      setError(err.message || "Invalid email or password.");
    } finally {
      setSigningIn(false);
    }
  };

  // ── Locked state: ask for email & password ───────────────────────────────────
  if (!token && !loading) {
    return (
      <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
        <nav className="flex items-center justify-between px-6 py-5 max-w-4xl mx-auto w-full">
          <BrandMark />
          <span className="text-sm" style={{ color: "var(--text-muted)" }}>Admin</span>
        </nav>
        <div className="flex-1 flex items-center justify-center px-4 pb-24">
          <div className="w-full max-w-sm">
            <SectionCard icon={KeyRound} title="Admin sign in">
              <p className="text-sm -mt-2 mb-4" style={{ color: "var(--text-muted)" }}>
                Sign in with your admin email and password.
              </p>
              <form onSubmit={handleLogin} className="space-y-4">
                <Field label="Email ID">
                  <Input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@example.com"
                    autoFocus
                    required
                  />
                </Field>
                <Field label="Password">
                  <Input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="••••••••••••"
                    required
                  />
                </Field>
                {error && (
                  <div className="rounded-md px-4 py-3 text-sm flex items-start gap-2" style={{ background: "#FEF2F2", border: "1px solid #FECACA", color: "var(--coral)" }}>
                    <AlertTriangle size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <Button type="submit" variant="primary" className="w-full" disabled={signingIn || !emailInput.trim() || !passwordInput}>
                  <ShieldCheck size={16} strokeWidth={1.75} />
                  {signingIn ? "Signing in…" : "Sign in"}
                </Button>
              </form>
            </SectionCard>
          </div>
        </div>
      </main>
    );
  }

  // ── Unlocked (Modern SaaS Sidebar + Workspace Shell) ─────────────────────────
  const tabs: { id: "overview" | "users" | "jobs" | "system"; label: string; icon: LucideIcon; tone: GlassTone }[] = [
    { id: "overview", label: "Overview & Funnel", icon: LayoutDashboard, tone: "blue" },
    { id: "users", label: `Users (${overview?.totals.users ?? 0})`, icon: Users, tone: "violet" },
    { id: "jobs", label: `Jobs & Pipeline (${overview?.totals.jobs_in_pool ?? 0})`, icon: Briefcase, tone: "amber" },
    { id: "system", label: "System & Logs", icon: Gauge, tone: "emerald" },
  ];
  const currentTab = tabs.find((t) => t.id === activeTab) ?? tabs[0];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row" style={{ background: "var(--bg)", color: "var(--text)" }}>
      {/* ── Desktop Left Sidebar ── */}
      <aside
        className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 z-30"
        style={{ background: "var(--surface)", borderRight: "1px solid var(--border)" }}
      >
        <div className="px-5 py-5 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border)" }}>
          <BrandMark />
          <span
            className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider"
            style={{ background: "#FEF3C7", color: "#B45309" }}
          >
            Admin
          </span>
        </div>

        <div className="flex-1 px-3 py-5 space-y-6 overflow-y-auto">
          <div>
            <div className="px-3 mb-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Workspace
            </div>
            <div className="space-y-1">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className="group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all text-left"
                    style={{
                      background: active ? "var(--surface-muted)" : "transparent",
                      color: active ? "var(--text)" : "var(--text-muted)",
                    }}
                  >
                    <GlassIcon icon={tab.icon} tone={active ? tab.tone : "slate"} size="sm" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-3 mb-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Quick Links
            </div>
            <div className="space-y-1">
              <a
                href="/admin/inspect"
                className="group flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium transition hover:bg-[var(--surface-muted)]"
                style={{ color: "var(--text-muted)" }}
              >
                <GlassIcon icon={Search} tone="violet" size="sm" />
                <span>Inspect Quality</span>
              </a>
              <a
                href="/dashboard"
                className="group flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium transition hover:bg-[var(--surface-muted)]"
                style={{ color: "var(--text-muted)" }}
              >
                <GlassIcon icon={TargetIconFallback} tone="emerald" size="sm" />
                <span>User Dashboard</span>
              </a>
              <a
                href="/"
                className="group flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium transition hover:bg-[var(--surface-muted)]"
                style={{ color: "var(--text-muted)" }}
              >
                <GlassIcon icon={Home} tone="amber" size="sm" />
                <span>Public Website</span>
              </a>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-3" style={{ borderTop: "1px solid var(--border)" }}>
          <div className="px-2">
            <div className="text-xs font-semibold truncate" style={{ color: "var(--text)" }}>gargey@dctwu.com</div>
            <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>Powered by dctwu.com</div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition hover:bg-[var(--surface-muted)]"
            style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}
          >
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>

      {/* ── Main Content Area ── */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header
          className="sticky top-0 z-20 px-5 sm:px-8 py-4 backdrop-blur-xl"
          style={{ background: "rgba(248, 250, 252, 0.86)", borderBottom: "1px solid var(--border)" }}
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="lg:hidden"><BrandMark /></div>
              <div className="hidden lg:flex items-center gap-2.5">
                <GlassIcon icon={currentTab.icon} tone={currentTab.tone} size="sm" />
                <h1 className="text-base font-bold" style={{ color: "var(--text)" }}>{currentTab.label}</h1>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold"
                style={{ background: "#DCFCE7", color: "#15803D" }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                Neon DB Live
              </span>
              <Button variant="secondary" onClick={() => load(token)} disabled={loading}>
                <RefreshCw size={14} strokeWidth={1.75} className={loading ? "animate-spin" : ""} />
                Refresh
              </Button>
              <button
                type="button"
                onClick={signOut}
                className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
                style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}
              >
                <LogOut size={14} />
              </button>
            </div>
          </div>

          {/* Mobile Tabs + Links */}
          <div className="lg:hidden mt-3 flex flex-wrap gap-1.5">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold transition"
                  style={{
                    background: active ? "var(--text)" : "var(--surface)",
                    color: active ? "#FFFFFF" : "var(--text-muted)",
                    border: `1px solid ${active ? "var(--text)" : "var(--border)"}`,
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </header>

        <div className="max-w-6xl mx-auto w-full flex-1 px-5 sm:px-8 py-8 space-y-8">
        {loading || !overview ? (
          <OverviewSkeleton />
        ) : (
          <>
            {activeTab === "overview" && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                  <StatCard icon={Users} label="Users" value={overview.totals.users} tone="blue" />
                  <StatCard icon={Gauge} label="Active" value={overview.totals.active_users} tone="emerald" />
                  <StatCard icon={Briefcase} label="Jobs in pool" value={overview.totals.jobs_in_pool} tone="amber" />
                  <StatCard icon={Send} label="Matches delivered" value={overview.totals.matches_delivered} tone="violet" />
                  <StatCard icon={MousePointerClick} label="Apply clicks" value={overview.totals.apply_clicks} tone="rose" />
                </div>

                <SectionCard icon={Users} iconTone="blue" title="Signup funnel">
                  <FunnelBar funnel={overview.funnel} />
                </SectionCard>

                <SectionCard icon={FileText} iconTone="emerald" title="PDF Engine & System Health">
                  <PdfEngineBadge diagnostic={overview.pdf_engine} />
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    Last refreshed: {new Date(overview.generated_at).toLocaleString()} · Powered by dctwu.com
                  </p>
                </SectionCard>
              </>
            )}

            {activeTab === "jobs" && (
              <>
                <SectionCard icon={Play} iconTone="amber" title="Pipeline controls">
                  <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
                    Trigger job collection, matching, or one-time pool backfills on demand.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant="primary" onClick={runPipeline} disabled={pipelineRunning}>
                      <Play size={15} strokeWidth={1.75} />
                      {pipelineRunning ? "Starting…" : "Run pipeline now"}
                    </Button>
                    <Button variant="secondary" onClick={backfillExperience} disabled={pipelineRunning}>
                      Backfill experience
                    </Button>
                    <Button variant="secondary" onClick={backfillSeniority} disabled={pipelineRunning}>
                      Backfill seniority
                    </Button>
                    <Button variant="secondary" onClick={classifyExperienceAi} disabled={pipelineRunning}>
                      Classify experience (AI)
                    </Button>
                  </div>
                  {pipelineMsg && (
                    <p className="mt-4 text-sm rounded-md px-4 py-3" style={{ background: "var(--surface-muted)", color: "var(--text)" }}>
                      {pipelineMsg}
                    </p>
                  )}
                </SectionCard>

                <SectionCard icon={Briefcase} iconTone="violet" title="Test job fetch">
                  <p className="text-sm mb-3" style={{ color: "var(--text-muted)" }}>
                    Live-check what Adzuna returns for a category&apos;s pipeline queries and whether our title filter keeps them.
                  </p>
                  <TestFetchPanel token={token} />
                </SectionCard>

                <SectionCard icon={Briefcase} iconTone="blue" title="Jobs pool">
                  <JobsPoolSearch token={token} />
                </SectionCard>
              </>
            )}

            {activeTab === "system" && (
              <>
                <SectionCard
                  icon={Gauge}
                  iconTone="emerald"
                  title={`API usage today (${overview.usage_date})`}
                  action={
                    <Button variant="secondary" onClick={probeProviders} disabled={probing}>
                      <RefreshCw size={15} strokeWidth={1.75} className={probing ? "animate-spin" : ""} />
                      {probing ? "Testing…" : "Test AI providers"}
                    </Button>
                  }
                >
                  <div className="space-y-5">
                    {overview.api_usage.map((row) => <UsageBar key={row.service} row={row} />)}
                  </div>
                  {probeResults && (
                    <div className="mt-5 space-y-2">
                      {probeResults.map((r) => (
                        <div key={r.provider} className="flex items-baseline gap-2 text-sm p-2 rounded-md" style={{ background: "var(--surface-muted)" }}>
                          <span className="font-semibold shrink-0" style={{ color: r.ok ? "#15803D" : "#B91C1C" }}>
                            {r.ok ? "✓" : "✗"} {r.provider}
                          </span>
                          <span className="text-xs font-mono break-all" style={{ color: "var(--text-muted)" }}>{r.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </SectionCard>

                <PdfFailuresPanel token={token} pdfEngine={overview.pdf_engine} />

                <SectionCard icon={Mail} iconTone="violet" title="Recent emails">
                  {!overview.email_history || overview.email_history.length === 0 ? (
                    <EmptyState
                      icon={Mail}
                      title="No emails logged yet"
                      description="Every digest attempt (sent or failed) will appear here."
                    />
                  ) : (
                    <div className="overflow-x-auto -mx-2">
                      <table className="w-full text-sm" style={{ minWidth: 640 }}>
                        <thead>
                          <tr className="text-left text-xs uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
                            <th className="px-2 py-2 font-semibold">Sent at</th>
                            <th className="px-2 py-2 font-semibold">To</th>
                            <th className="px-2 py-2 font-semibold">Type</th>
                            <th className="px-2 py-2 font-semibold">Status</th>
                            <th className="px-2 py-2 font-semibold">Via</th>
                            <th className="px-2 py-2 font-semibold">Detail</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overview.email_history.map((row, i) => (
                            <tr key={i} style={{ borderTop: "1px solid var(--border)" }}>
                              <td className="px-2 py-2.5 text-xs whitespace-nowrap" style={{ color: "var(--text-muted)" }}>
                                {row.sent_at ? new Date(row.sent_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}
                              </td>
                              <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text)" }}>{row.user_email}</td>
                              <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>{row.type?.replace(/_/g, " ")}</td>
                              <td className="px-2 py-2.5">
                                <span
                                  className="text-xs font-semibold"
                                  style={{ color: row.status === "sent" ? "var(--success)" : "var(--coral)" }}
                                >
                                  {row.status}
                                </span>
                              </td>
                              <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>{row.provider || "—"}</td>
                              <td className="px-2 py-2.5 text-xs" style={{ color: "var(--text-muted)" }}>
                                <div>{row.subject || "—"}</div>
                                {row.error_message && (
                                  <div
                                    className="mt-0.5"
                                    style={{ color: row.status === "sent" ? "var(--text-muted)" : "var(--coral)" }}
                                  >
                                    {row.error_message}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SectionCard>
              </>
            )}

            {activeTab === "users" && (
              <>
                <SuspectEmailsPanel token={token} />

                <SectionCard icon={Users} iconTone="blue" title="Users">
                  {overview.users.length === 0 ? (
                    <EmptyState
                      icon={Users}
                      title="No users yet"
                      description="Signups will show up here the moment someone confirms a profile."
                    />
                  ) : (
                    <div className="overflow-x-auto -mx-2">
                      <table className="w-full text-sm" style={{ minWidth: 900 }}>
                        <thead>
                          <tr className="text-left text-xs uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
                            <th className="px-2 py-2 font-semibold">User</th>
                            <th className="px-2 py-2 font-semibold">Category</th>
                            <th className="px-2 py-2 font-semibold">Resume</th>
                            <th className="px-2 py-2 font-semibold text-right">Today</th>
                            <th className="px-2 py-2 font-semibold text-right">Total</th>
                            <th className="px-2 py-2 font-semibold text-right">PDFs</th>
                            <th className="px-2 py-2 font-semibold text-right">Applied</th>
                            <th className="px-2 py-2 font-semibold text-right">Interviews</th>
                            <th className="px-2 py-2 font-semibold text-right">Offers</th>
                            <th className="px-2 py-2 font-semibold">Last digest</th>
                            <th className="px-2 py-2 font-semibold" title="Per-user limits: AI resumes/day · jobs/day (blank = default)">Limits</th>
                            <th className="px-2 py-2 font-semibold" />
                          </tr>
                        </thead>
                        <tbody>
                          {overview.users.map((u) => (
                            <tr key={u.id} style={{ borderTop: "1px solid var(--border)" }}>
                              <td className="px-2 py-3">
                                <div className="font-medium" style={{ color: "var(--text)" }}>{u.name}</div>
                                <div className="text-xs" style={{ color: "var(--text-muted)" }}>{u.email}</div>
                                {u.email_suspect && (
                                  <div className="text-xs mt-0.5 font-medium" style={{ color: "#B91C1C" }}>
                                    ⚠ {u.email_suspect} Every email to this address bounces — fix or delete this user.
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-3" style={{ color: "var(--text-muted)" }}>
                                {u.job_category.replace(/_/g, " ")}
                              </td>
                              <td className="px-2 py-3">
                                {u.has_resume ? (
                                  <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: "var(--success)" }}>
                                    <FileText size={13} strokeWidth={2} /> Uploaded
                                  </span>
                                ) : (
                                  <span className="text-xs" style={{ color: "var(--text-muted)" }}>Manual</span>
                                )}
                              </td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.matches_today}</td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.matches_total}</td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.resumes_ready}</td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.applied}</td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.interviewing}</td>
                              <td className="px-2 py-3 text-right tabular-nums" style={{ color: "var(--text)" }}>{u.offered}</td>
                              <td className="px-2 py-3 text-xs" style={{ color: "var(--text-muted)" }}>{u.last_digest_date || "—"}</td>
                              <td className="px-2 py-3">
                                <OverridesEditor token={token} user={u} onSaved={() => load(token)} />
                              </td>
                              <td className="px-2 py-3">
                                <div className="flex flex-col gap-1">
                                  <a
                                    href={u.dashboard_token ? `/dashboard?t=${encodeURIComponent(u.dashboard_token)}` : "/dashboard"}
                                    className="text-xs font-medium hover:underline"
                                    style={{ color: "var(--primary)" }}
                                  >
                                    View dashboard
                                  </a>
                                  <a
                                    href={`/admin/inspect?user_id=${u.id}`}
                                    className="text-xs font-medium hover:underline"
                                    style={{ color: "var(--text-muted)" }}
                                    title="See the real matches + AI resume text for this user"
                                  >
                                    Inspect quality
                                  </a>
                                  <RematchButton token={token} userId={u.id} />
                                  <DeleteUserButton token={token} userId={u.id} email={u.email} onDeleted={() => load(token)} />
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SectionCard>
              </>
            )}
          </>
        )}
      </div>

      <footer className="px-6 py-6 text-center text-xs" style={{ borderTop: "1px solid var(--border)", color: "var(--text-muted)" }}>
        AI Career Copilot · Powered by{" "}
        <a href="https://dctwu.com" target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: "var(--text)" }}>
          dctwu.com
        </a>{" "}
        · gargey@dctwu.com
      </footer>
      </div>
    </div>
  );
}
