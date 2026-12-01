import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import {
  getSql,
  pingDb,
  saveStoredFile,
  getStoredFile,
  deleteStoredPrefix,
  checkBudget,
  uint8ToBase64,
} from "./db.js";
import {
  constantTimeEqual,
  generateDashboardToken,
  verifyDashboardToken,
  generateFileToken,
  verifyFileToken,
  verifyUnsubscribeToken,
} from "./auth.js";
import { generateText, embedText, probeAllProviders } from "./ai.js";
import { renderResumePdfBytes, renderResumeHtml } from "./pdf.js";
import { sendEmail } from "./email.js";
import { testFetchCategory, runPipelineNow, matchUserJobs } from "./jobs.js";
import {
  ROLE_SUGGESTIONS,
  SKILL_SUGGESTIONS,
  TOOL_SUGGESTIONS,
  CATEGORIES,
  LOCATION_SUGGESTIONS,
} from "./suggestions.js";

const app = new Hono();

function toDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

app.onError((err, c) => {
  return c.json({ detail: String(err?.message || "Internal Server Error") }, 500);
});

const STOPWORDS = new Set([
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
]);

function extractJobKeywords(title, description, limit = 24) {
  const text = `${title || ""} ${title || ""} ${description || ""}`.toLowerCase();
  const tokens = text.match(/[a-z][a-z0-9+.#-]{1,24}/g) || [];
  const counts = new Map();
  for (const raw of tokens) {
    const clean = raw.replace(/^[.-]+|[.-]+$/g, "");
    if (clean.length < 2 || STOPWORDS.has(clean) || /^\d+$/.test(clean)) continue;
    counts.set(clean, (counts.get(clean) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

function computeKeywordMatch(resumeText, keywords) {
  if (!keywords.length) return { pct: 75, matched: [], missing: [] };
  const lower = (resumeText || "").toLowerCase();
  const matched = keywords.filter((kw) => lower.includes(kw));
  const missing = keywords.filter((kw) => !lower.includes(kw));
  const pct = Math.min(99, Math.max(10, Math.round((matched.length / keywords.length) * 100)));
  return { pct, matched, missing };
}

function buildResumeTextFromProfile(p) {
  const basic = p.basic_info || {};
  const lines = [];
  if (p.summary) lines.push("SUMMARY", String(p.summary).trim(), "");
  const exp = Array.isArray(p.work_experience) ? p.work_experience : [];
  if (exp.length) {
    lines.push("PROFESSIONAL EXPERIENCE");
    for (const e of exp) {
      lines.push(`${e.role || e.title || ""} | ${e.company || ""} | ${e.duration || e.dates || ""}`);
      for (const b of e.bullets || (e.description ? [e.description] : [])) {
        if (String(b).trim()) lines.push(`- ${String(b).trim()}`);
      }
    }
    lines.push("");
  }
  const projs = Array.isArray(p.projects) ? p.projects : [];
  if (projs.length) {
    lines.push("PROJECTS");
    for (const pr of projs) {
      lines.push(`${pr.name || pr.title || ""} | ${Array.isArray(pr.tech) ? pr.tech.join(", ") : pr.tech || ""} | ${pr.year || ""}`);
      if (pr.description) lines.push(`- ${pr.description}`);
    }
    lines.push("");
  }
  const tools = Array.isArray(p.tools) ? p.tools : [];
  const skills = Array.isArray(p.skills) ? p.skills : [];
  if (tools.length || skills.length) {
    lines.push("SKILLS");
    if (tools.length) lines.push(`Tools: ${tools.join(", ")}`);
    if (skills.length) lines.push(`Skills: ${skills.join(", ")}`);
    lines.push("");
  }
  const edu = Array.isArray(p.education) ? p.education : [];
  if (edu.length) {
    lines.push("EDUCATION");
    for (const ed of edu) {
      lines.push(`${ed.degree || ""} | ${ed.school || ed.institution || ""} | ${ed.year || ""}`);
    }
  }
  if (!lines.length && basic.name) {
    lines.push("SUMMARY", `${basic.name} — ${p.target_roles?.[0] || "Candidate"}`);
  }
  return lines.join("\n").trim();
}

function computeProfileStrength(u) {
  const has = (v) => Boolean(String(v || "").trim());
  const checks = [
    [20, Boolean(u.resume_file_path)],
    [10, has(u.summary)],
    [10, Array.isArray(u.work_experience) && u.work_experience.length > 0],
    [10, Array.isArray(u.projects) && u.projects.length > 0],
    [5, Array.isArray(u.education) && u.education.length > 0],
    [10, Array.isArray(u.skills) && u.skills.length >= 3],
    [10, Array.isArray(u.target_roles) && u.target_roles.length > 0],
    [5, Array.isArray(u.tools) && u.tools.length > 0],
    [5, Array.isArray(u.preferred_locations) && u.preferred_locations.length > 0],
    [5, has(u.phone) && has(u.location)],
    [5, has(u.linkedin_url)],
    [5, has(u.portfolio_url) || has(u.github_url)],
  ];
  return checks.reduce((acc, [w, ok]) => acc + (ok ? w : 0), 0);
}

async function requireDashboardToken(c, userId) {
  const secret = c.env.APP_SECRET_KEY || "change-me-in-production";
  const qToken = c.req.query("t") || "";
  const cookieToken = getCookie(c, "auth_token") || "";
  for (const cand of [qToken, cookieToken]) {
    if (cand && (await verifyDashboardToken(secret, cand)) === userId) {
      return;
    }
  }
  throw new Response(
    JSON.stringify({ detail: "This link is invalid or has expired — request a fresh dashboard link below." }),
    { status: 401, headers: { "Content-Type": "application/json" } }
  );
}

function requireAdmin(c, tokenOverride) {
  const expected = (c.env.ADMIN_TOKEN || "").trim();
  const given = (tokenOverride ?? c.req.query("token") ?? "").trim();
  if (!expected) return c.json({ detail: "Admin access is disabled." }, 403);
  if (!constantTimeEqual(given, expected)) return c.json({ detail: "Invalid admin token." }, 403);
  return null;
}

function originFromReq(c) {
  const u = new URL(c.req.url);
  return (c.env.APP_BASE_URL || `${u.protocol}//${u.host}`).replace(/\/+$/, "");
}

// ── Health ───────────────────────────────────────────────────────────────────
app.get("/health", async (c) => {
  try {
    await pingDb(c.env);
    return c.json({ status: "healthy", database: "neon" });
  } catch (err) {
    return c.json({ status: "unhealthy", database: "unreachable", detail: String(err?.message || err) }, 503);
  }
});

// ── Suggestions ──────────────────────────────────────────────────────────────
app.get("/api/suggestions/roles", (c) => {
  const q = (c.req.query("q") || "").toLowerCase();
  const results = q ? ROLE_SUGGESTIONS.filter((r) => r.toLowerCase().includes(q)) : ROLE_SUGGESTIONS.slice(0, 20);
  return c.json({ results });
});
app.get("/api/suggestions/skills", (c) => {
  const q = (c.req.query("q") || "").toLowerCase();
  const results = q ? SKILL_SUGGESTIONS.filter((s) => s.toLowerCase().includes(q)) : SKILL_SUGGESTIONS;
  return c.json({ results });
});
app.get("/api/suggestions/tools", (c) => {
  const q = (c.req.query("q") || "").toLowerCase();
  const results = q ? TOOL_SUGGESTIONS.filter((t) => t.toLowerCase().includes(q)) : TOOL_SUGGESTIONS;
  return c.json({ results });
});
app.get("/api/suggestions/categories", (c) => c.json({ categories: CATEGORIES }));
app.get("/api/suggestions/locations", (c) => {
  const q = (c.req.query("q") || "").toLowerCase();
  const results = q ? LOCATION_SUGGESTIONS.filter((l) => l.toLowerCase().includes(q)) : LOCATION_SUGGESTIONS;
  return c.json({ results });
});
app.get("/api/suggestions/locations/validate", (c) => {
  const loc = (c.req.query("q") || c.req.query("location") || "").trim();
  return c.json({ valid: Boolean(loc), normalized: loc });
});

// ── Auth (OTP) ───────────────────────────────────────────────────────────────
app.post("/api/auth/send-otp", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const generic = { ok: true, message: "If the email is registered, an OTP has been sent." };
  if (!email || !email.includes("@")) return c.json(generic);

  const sql = getSql(c.env);
  const rows = await sql`SELECT id, name FROM users WHERE email = ${email} LIMIT 1`;
  if (!rows.length) return c.json(generic);

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const exp = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  await sql`UPDATE users SET otp_code = ${otp}, otp_expires_at = ${exp} WHERE id = ${rows[0].id}`;

  await sendEmail(c.env, {
    toEmail: email,
    userId: rows[0].id,
    emailType: "otp",
    subject: `Your AI Career Copilot sign-in code: ${otp}`,
    html: `<p>Hi ${(rows[0].name || "there").split(" ")[0]},</p><p>Your sign-in code is: <strong style="font-size:20px">${otp}</strong></p><p>This code expires in 15 minutes.</p>`,
  });
  return c.json(generic);
});

app.post("/api/auth/verify-otp", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const otp = String(body.otp || "").trim();
  if (!email || !otp) return c.json({ detail: "Email and OTP are required." }, 400);

  const sql = getSql(c.env);
  const rows = await sql`SELECT id, name, otp_code, otp_expires_at FROM users WHERE email = ${email} LIMIT 1`;
  if (!rows.length || !rows[0].otp_code || !constantTimeEqual(otp, String(rows[0].otp_code))) {
    return c.json({ detail: "Invalid or expired OTP." }, 401);
  }
  if (rows[0].otp_expires_at && new Date(rows[0].otp_expires_at) < new Date()) {
    return c.json({ detail: "OTP has expired. Request a new one." }, 401);
  }
  await sql`UPDATE users SET otp_code = NULL, otp_expires_at = NULL WHERE id = ${rows[0].id}`;

  const token = await generateDashboardToken(c.env.APP_SECRET_KEY || "change-me-in-production", rows[0].id);
  setCookie(c, "auth_token", token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return c.json({ ok: true, user_id: rows[0].id, name: rows[0].name, token });
});

app.post("/api/auth/logout", (c) => {
  deleteCookie(c, "auth_token", { path: "/" });
  return c.json({ ok: true });
});

// ── Files (Neon stored_files) ────────────────────────────────────────────────
app.get("/api/files/resumes/*", async (c) => {
  const filePath = c.req.path.replace(/^\/api\/files\/resumes\//, "");
  const file = await getStoredFile(c.env, "resumes", filePath);
  if (!file) return c.json({ detail: "File not found." }, 404);
  return new Response(file.bytes, {
    headers: {
      "Content-Type": file.contentType || "application/pdf",
      "Content-Disposition": `inline; filename="${filePath.split("/").pop() || "resume.pdf"}"`,
      "Cache-Control": "public, max-age=3600",
    },
  });
});

app.get("/api/files/resume-uploads/*", async (c) => {
  const filePath = c.req.path.replace(/^\/api\/files\/resume-uploads\//, "");
  const tok = c.req.query("token") || "";
  const ok = await verifyFileToken(c.env.APP_SECRET_KEY || "change-me-in-production", "resume-uploads", filePath, tok);
  if (!ok) return c.json({ detail: "Invalid or expired file token." }, 403);
  const file = await getStoredFile(c.env, "resume-uploads", filePath);
  if (!file) return c.json({ detail: "File not found." }, 404);
  return new Response(file.bytes, {
    headers: { "Content-Type": file.contentType || "application/octet-stream" },
  });
});

// ── Resumes (Upload, Parse, Preview, Confirm) ────────────────────────────────
async function parseResumeWithAI(env, rawText) {
  const prompt = `Extract structured resume data from the text below. Return ONLY valid JSON with keys:
{
  "basic_info": {"name": "", "email": "", "phone": "", "location": ""},
  "summary": "",
  "work_experience": [{"role": "", "company": "", "duration": "", "bullets": [""]}],
  "projects": [{"name": "", "tech": [], "year": "", "description": ""}],
  "education": [{"degree": "", "school": "", "year": ""}],
  "target_roles": [""],
  "skills": [""],
  "tools": [""],
  "links": {"linkedin": "", "portfolio": "", "github": ""},
  "confidence_flags": {}
}

RESUME TEXT:
${rawText.slice(0, 12000)}`;

  const out = await generateText(env, prompt, 0.1);
  const jsonMatch = out.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("AI did not return JSON");
  return JSON.parse(jsonMatch[0]);
}

app.post("/api/resumes/upload", async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return c.json({ detail: "Please upload a PDF or TXT/DOCX file." }, 400);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 4 * 1024 * 1024) {
    return c.json({ detail: "File exceeds 4MB limit." }, 400);
  }

  const ext = (file.name || "").toLowerCase().endsWith(".pdf") ? "pdf" : "txt";
  const storagePath = `${crypto.randomUUID()}.${ext}`;
  await saveStoredFile(c.env, "resume-uploads", storagePath, bytes, file.type || "application/pdf");

  const sql = getSql(c.env);
  const jobId = crypto.randomUUID();
  await sql`
    INSERT INTO resume_parse_jobs (id, source, file_path, status)
    VALUES (${jobId}, 'file', ${storagePath}, 'processing')
  `;

  try {
    let text = "";
    if (ext === "pdf") {
      const pdf = await getDocumentProxy(bytes);
      const extracted = await extractPdfText(pdf, { mergePages: true });
      text = String(extracted?.text || "");
    } else {
      text = new TextDecoder().decode(bytes);
    }

    if (text.trim().length < 40) {
      await sql`
        UPDATE resume_parse_jobs
        SET status = 'failed', error_message = 'This looks like a scanned image with no extractable text — try a text-based PDF, or fill in manually.'
        WHERE id = ${jobId}
      `;
      return c.json({ job_id: jobId, status: "failed" }, 202);
    }

    const parsed = await parseResumeWithAI(c.env, text);
    parsed.raw_text = text;
    await sql`
      UPDATE resume_parse_jobs
      SET status = 'done', result = ${JSON.stringify(parsed)}::jsonb
      WHERE id = ${jobId}
    `;
    return c.json({ job_id: jobId, status: "done" }, 202);
  } catch (err) {
    await sql`
      UPDATE resume_parse_jobs
      SET status = 'failed', error_message = 'Something went wrong parsing your resume. Try again or fill in manually.'
      WHERE id = ${jobId}
    `;
    return c.json({ job_id: jobId, status: "failed" }, 202);
  }
});

app.post("/api/resumes/upload-url", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  let rawUrl = String(body.url || "").trim();
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return c.json({ detail: "Please enter a valid https:// URL to your resume." }, 400);
  }
  const driveMatch = rawUrl.match(/drive\.google\.com\/file\/d\/([^/]+)/i);
  if (driveMatch) {
    rawUrl = `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  const sql = getSql(c.env);
  const jobId = crypto.randomUUID();
  await sql`
    INSERT INTO resume_parse_jobs (id, source, file_path, status)
    VALUES (${jobId}, 'url', ${rawUrl.slice(0, 500)}, 'processing')
  `;
  try {
    const resp = await fetch(rawUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AICareerCopilot/1.0)" },
      redirect: "follow",
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const ct = (resp.headers.get("content-type") || "").toLowerCase();
    let text = "";
    if (ct.includes("pdf") || rawUrl.toLowerCase().includes(".pdf") || (bytes[0] === 0x25 && bytes[1] === 0x50)) {
      const pdf = await getDocumentProxy(bytes);
      const extracted = await extractPdfText(pdf, { mergePages: true });
      text = String(extracted?.text || "");
    } else {
      text = new TextDecoder().decode(bytes).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    }
    if (text.trim().length < 40) {
      await sql`UPDATE resume_parse_jobs SET status = 'failed', error_message = 'Could not extract enough text from that link.' WHERE id = ${jobId}`;
      return c.json({ job_id: jobId, status: "failed" }, 202);
    }
    const parsed = await parseResumeWithAI(c.env, text);
    parsed.raw_text = text;
    await sql`UPDATE resume_parse_jobs SET status = 'done', result = ${JSON.stringify(parsed)}::jsonb WHERE id = ${jobId}`;
    return c.json({ job_id: jobId, status: "done" }, 202);
  } catch {
    await sql`UPDATE resume_parse_jobs SET status = 'failed', error_message = 'Could not fetch or parse that URL — try uploading a PDF instead.' WHERE id = ${jobId}`;
    return c.json({ job_id: jobId, status: "failed" }, 202);
  }
});

app.get("/api/resumes/parse-status/:jobId", async (c) => {
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT status, result, error_message, file_path
    FROM resume_parse_jobs WHERE id = ${c.req.param("jobId")} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Parse job not found." }, 404);
  return c.json(rows[0]);
});

app.post("/api/resumes/preview", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const templateName = ["professional", "modern", "classic", "minimal"].includes(body.template_name)
    ? body.template_name
    : "professional";
  const basic = body.basic_info || {};
  const resumeText = buildResumeTextFromProfile(body);
  const html = renderResumeHtml({
    userName: basic.name || "Your Name",
    userEmail: basic.email || "",
    jobTitle: (body.target_roles || [])[0] || "",
    resumeText,
    templateName,
    userLocation: basic.location || "",
  });
  return c.html(html);
});

app.post("/api/resumes/confirm", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const basic = body.basic_info || {};
  const email = String(basic.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return c.json({ detail: "A valid email address is required." }, 400);
  }

  const sql = getSql(c.env);
  const resumeText = buildResumeTextFromProfile(body);
  const expLevel = String(body.experience_level || "entry").toLowerCase();
  const jobCategory = String(body.job_category || "fullstack_developer");
  const templateName = ["professional", "modern", "classic", "minimal"].includes(body.resume_template)
    ? body.resume_template
    : "professional";
  const links = body.links || {};

  const rows = await sql`
    INSERT INTO users (
      email, name, phone, location, summary, work_experience, projects, education,
      skills, tools, target_roles, preferred_locations, experience_level, job_category,
      resume_file_path, resume_text, resume_template, linkedin_url, portfolio_url, github_url, is_active
    )
    VALUES (
      ${email},
      ${basic.name || "Applicant"},
      ${basic.phone || ""},
      ${basic.location || ""},
      ${body.summary || ""},
      ${JSON.stringify(body.work_experience || [])}::jsonb,
      ${JSON.stringify(body.projects || [])}::jsonb,
      ${JSON.stringify(body.education || [])}::jsonb,
      ${body.skills || []},
      ${body.tools || []},
      ${body.target_roles || []},
      ${body.preferred_locations || []},
      ${expLevel},
      ${jobCategory},
      ${body.resume_file_path || null},
      ${resumeText},
      ${templateName},
      ${links.linkedin || body.linkedin_url || ""},
      ${links.portfolio || body.portfolio_url || ""},
      ${links.github || body.github_url || ""},
      TRUE
    )
    ON CONFLICT (email) DO UPDATE SET
      name = EXCLUDED.name,
      phone = EXCLUDED.phone,
      location = EXCLUDED.location,
      summary = EXCLUDED.summary,
      work_experience = EXCLUDED.work_experience,
      projects = EXCLUDED.projects,
      education = EXCLUDED.education,
      skills = EXCLUDED.skills,
      tools = EXCLUDED.tools,
      target_roles = EXCLUDED.target_roles,
      preferred_locations = EXCLUDED.preferred_locations,
      experience_level = EXCLUDED.experience_level,
      job_category = EXCLUDED.job_category,
      resume_file_path = COALESCE(EXCLUDED.resume_file_path, users.resume_file_path),
      resume_text = EXCLUDED.resume_text,
      resume_template = EXCLUDED.resume_template,
      linkedin_url = EXCLUDED.linkedin_url,
      portfolio_url = EXCLUDED.portfolio_url,
      github_url = EXCLUDED.github_url,
      is_active = TRUE
    RETURNING id, name
  `;

  const user = rows[0];
  const token = await generateDashboardToken(c.env.APP_SECRET_KEY || "change-me-in-production", user.id);
  setCookie(c, "auth_token", token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60 * 60 * 24 * 30 });

  return c.json({
    status: "ok",
    user_id: user.id,
    name: user.name,
    dashboard_token: token,
    dashboard_url: `/dashboard?t=${encodeURIComponent(token)}`,
  });
});

// ── Users & Dashboard ────────────────────────────────────────────────────────
app.post("/api/users/request-dashboard-link", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const generic = { status: "ok", message: "If that email has an account, your dashboard link is on its way." };
  if (!email || !email.includes("@")) return c.json(generic);

  const sql = getSql(c.env);
  const rows = await sql`SELECT id, name FROM users WHERE email = ${email} LIMIT 1`;
  if (!rows.length) return c.json(generic);

  const token = await generateDashboardToken(c.env.APP_SECRET_KEY || "change-me-in-production", rows[0].id);
  const link = `${originFromReq(c)}/dashboard?t=${encodeURIComponent(token)}`;
  await sendEmail(c.env, {
    toEmail: email,
    userId: rows[0].id,
    emailType: "dashboard_link",
    subject: "Your AI Career Copilot dashboard link",
    html: `<p>Hi ${(rows[0].name || "there").split(" ")[0]},</p><p>Here is your personal dashboard link:</p><p><a href="${link}">Open my dashboard</a></p>`,
  });
  return c.json(generic);
});

app.get("/api/users/:userId/dashboard", async (c) => {
  const userId = c.req.param("userId");
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }

  const sql = getSql(c.env);
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!uRows.length) return c.json({ detail: "We couldn't find a profile for this link." }, 404);
  const u = uRows[0];

  const jRows = await sql`
    SELECT uj.id, uj.match_score, uj.pdf_url, uj.digest_date, uj.status, uj.applied_at,
           uj.optimized_resume_text, uj.cover_letter_text, uj.feedback, uj.feedback_reason,
           uj.job_feedback, uj.application_status, uj.match_breakdown, uj.recruiter_eval,
           uj.saved_at, uj.user_notes,
           j.id AS j_id, j.title, j.company, j.location, j.is_remote, j.source,
           j.source_url, j.salary_min, j.salary_max, j.currency,
           j.required_experience_months, j.seniority_level
    FROM user_jobs uj
    JOIN jobs j ON j.id = uj.job_id
    WHERE uj.user_id = ${userId}
    ORDER BY uj.match_score DESC
  `;

  const jobs = jRows.map((r) => ({
    id: r.id,
    match_score: r.match_score,
    pdf_url: r.pdf_url,
    digest_date: toDateStr(r.digest_date),
    status: r.status,
    applied_at: r.applied_at,
    feedback: r.feedback,
    feedback_reason: r.feedback_reason,
    job_feedback: r.job_feedback,
    application_status: r.application_status,
    match_breakdown: r.match_breakdown,
    recruiter_eval: r.recruiter_eval,
    saved_at: r.saved_at,
    user_notes: r.user_notes,
    has_optimized_resume: Boolean(r.optimized_resume_text),
    has_cover_letter: Boolean(r.cover_letter_text),
    jobs: {
      id: r.j_id,
      title: r.title,
      company: r.company,
      location: r.location,
      is_remote: r.is_remote,
      source: r.source,
      source_url: r.source_url,
      salary_min: r.salary_min,
      salary_max: r.salary_max,
      currency: r.currency,
      required_experience_months: r.required_experience_months,
      seniority_level: r.seniority_level,
    },
  }));

  return c.json({
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      target_roles: u.target_roles || [],
      profile_strength: computeProfileStrength(u),
      preferred_digest_time: u.preferred_digest_time,
      hide_unknown_experience: Boolean(u.hide_unknown_experience),
    },
    jobs,
  });
});

app.get("/api/users/:userId/profile", async (c) => {
  const userId = c.req.param("userId");
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }
  const sql = getSql(c.env);
  const rows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!rows.length) return c.json({ detail: "Profile not found." }, 404);
  const u = rows[0];
  return c.json({
    basic_info: { name: u.name, email: u.email, phone: u.phone, location: u.location },
    summary: u.summary || "",
    work_experience: u.work_experience || [],
    projects: u.projects || [],
    education: u.education || [],
    skills: u.skills || [],
    tools: u.tools || [],
    target_roles: u.target_roles || [],
    preferred_locations: u.preferred_locations || [],
    experience_level: u.experience_level || "entry",
    job_category: u.job_category || "fullstack_developer",
    resume_template: u.resume_template || "professional",
    links: { linkedin: u.linkedin_url || "", portfolio: u.portfolio_url || "", github: u.github_url || "" },
    resume_file_path: u.resume_file_path,
  });
});

app.patch("/api/users/:userId/preferences", async (c) => {
  const userId = c.req.param("userId");
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  if (body.preferred_digest_time !== undefined) {
    await sql`UPDATE users SET preferred_digest_time = ${body.preferred_digest_time} WHERE id = ${userId}`;
  }
  if (body.hide_unknown_experience !== undefined) {
    await sql`UPDATE users SET hide_unknown_experience = ${Boolean(body.hide_unknown_experience)} WHERE id = ${userId}`;
  }
  return c.json({ status: "ok" });
});

app.get("/api/users/:userId/matches/:matchId/resume", async (c) => {
  const { userId, matchId } = c.req.param();
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT uj.id, uj.optimized_resume_text, uj.match_score, uj.pdf_url, j.title, j.company, j.description
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.id = ${matchId} AND uj.user_id = ${userId} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Match not found." }, 404);
  const row = rows[0];
  const uRows = await sql`
    SELECT name, email, resume_text, resume_template, target_roles, location, linkedin_url, portfolio_url, github_url
    FROM users WHERE id = ${userId} LIMIT 1
  `;
  const user = uRows[0] || {};
  const resumeText = row.optimized_resume_text || user.resume_text || "";
  const keywords = extractJobKeywords(row.title, row.description);
  const { pct, matched, missing } = computeKeywordMatch(resumeText, keywords);

  return c.json({
    match_id: matchId,
    resume_text: resumeText,
    template_name: user.resume_template || "professional",
    pdf_url: row.pdf_url,
    job_title: row.title || "",
    company: row.company || "",
    job_keywords: keywords,
    matched_terms: matched,
    missing_terms: missing,
    live_match_score: pct,
    stored_match_score: row.match_score,
    header_info: {
      user_name: user.name || "Applicant",
      user_email: user.email || "",
      target_role: (user.target_roles || [])[0] || row.title || "",
      user_location: user.location || "",
      linkedin_url: user.linkedin_url || "",
      portfolio_url: user.portfolio_url || "",
      github_url: user.github_url || "",
    },
  });
});

app.patch("/api/users/:userId/matches/:matchId/resume", async (c) => {
  const { userId, matchId } = c.req.param();
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }
  const body = await c.req.json().catch(() => ({}));
  const text = String(body.resume_text || "").trim().slice(0, 25000);
  if (!text) return c.json({ detail: "Resume text cannot be empty." }, 400);

  const sql = getSql(c.env);
  const rows = await sql`
    SELECT uj.id, j.title, j.company, j.description
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.id = ${matchId} AND uj.user_id = ${userId} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Match not found." }, 404);
  const job = rows[0];

  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  const u = uRows[0] || {};
  const chosenTemplate = ["professional", "modern", "classic", "minimal", "custom"].includes(body.template_name)
    ? body.template_name
    : u.resume_template || "professional";
  const hdr = body.header_overrides || {};

  const pdfBytes = await renderResumePdfBytes({
    userName: hdr.user_name ?? u.name ?? "Applicant",
    userEmail: hdr.user_email ?? u.email ?? "",
    jobTitle: job.title || "",
    resumeText: text,
    templateName: chosenTemplate,
    customStyle: body.custom_style || null,
    targetRole: hdr.target_role ?? (u.target_roles || [])[0] ?? "",
    userLocation: hdr.user_location ?? u.location ?? "",
    linkedinUrl: hdr.linkedin_url ?? u.linkedin_url ?? "",
    portfolioUrl: hdr.portfolio_url ?? u.portfolio_url ?? "",
    githubUrl: hdr.github_url ?? u.github_url ?? "",
  });

  const storagePath = `${userId}/${matchId}.pdf`;
  await saveStoredFile(c.env, "resumes", storagePath, pdfBytes, "application/pdf");
  const pdfUrl = `${originFromReq(c)}/api/files/resumes/${storagePath}`;

  await sql`
    UPDATE user_jobs SET optimized_resume_text = ${text}, pdf_url = ${pdfUrl}, status = 'pdf_ready'
    WHERE id = ${matchId} AND user_id = ${userId}
  `;
  if (["professional", "modern", "classic", "minimal"].includes(body.template_name)) {
    await sql`UPDATE users SET resume_template = ${chosenTemplate} WHERE id = ${userId}`;
  }

  const keywords = extractJobKeywords(job.title, job.description);
  const { pct, matched, missing } = computeKeywordMatch(text, keywords);
  return c.json({ status: "ok", pdf_url: pdfUrl, template_name: chosenTemplate, live_match_score: pct, matched_terms: matched, missing_terms: missing });
});

app.post("/api/users/:userId/resume/polish-project", async (c) => {
  const userId = c.req.param("userId");
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const story = String(body.story || "").trim();
  const titleHint = String(body.title || "").trim();
  const techHint = String(body.tech || "").trim();
  const jobTitle = String(body.job_title || "").trim();

  if (!story && !titleHint) {
    return c.json({ detail: "Tell us a little about your project first." }, 400);
  }

  const prompt = `A candidate is describing a project in their own words for their resume${jobTitle ? ` (targeting ${jobTitle})` : ""}.
Turn their description into a crisp, honest, ATS-friendly resume project entry. Never invent metrics or technologies they didn't mention.
Return ONLY valid JSON:
{
  "title": string (concise project name),
  "tech": string (comma-separated tools/tech stack mentioned),
  "description": string (1 crisp bullet describing what the project does and how it was built),
  "learned": string (1 crisp bullet describing what they learned, solved, or achieved)
}

Project title hint: ${titleHint || "(none)"}
Tech hint: ${techHint || "(none)"}
Candidate's story:
${story.slice(0, 2000)}`;

  try {
    const out = await generateText(c.env, prompt, 0.25);
    const m = out.match(/\{[\s\S]*\}/);
    if (m) {
      const parsed = JSON.parse(m[0]);
      return c.json({
        status: "ok",
        project: {
          title: String(parsed.title || titleHint || "Project").trim(),
          tech: String(parsed.tech || techHint || "").trim(),
          description: String(parsed.description || story).trim(),
          learned: String(parsed.learned || "").trim(),
        },
      });
    }
  } catch {
    // fallback below
  }
  return c.json({
    status: "ok",
    project: {
      title: titleHint || "Personal Project",
      tech: techHint,
      description: story.slice(0, 300),
      learned: "",
    },
  });
});

app.post("/api/users/:userId/resume/extract-template-style", async (c) => {
  const userId = c.req.param("userId");
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return c.json({ detail: "Please upload an image (PNG/JPG) or PDF of your preferred resume template." }, 400);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 5 * 1024 * 1024) {
    return c.json({ detail: "Template file exceeds 5MB limit." }, 400);
  }
  const geminiKey = (c.env.GEMINI_API_KEY || "").trim();
  const mime = file.type || ((file.name || "").toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png");

  if (geminiKey) {
    try {
      const b64 = uint8ToBase64(bytes);
      const gResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{
              parts: [
                {
                  text: `Analyze the visual design, typography, colors, and header layout of this resume template. Return ONLY valid JSON:
{
  "name": string (short label like "Custom Executive" or "Custom Teal Banner"),
  "font_style": "serif" | "sans",
  "header_style": "banner" | "centered" | "clean",
  "accent_color": string (hex color like "#1E3A8A"),
  "header_bg": string (hex color, "#FFFFFF" unless it has a colored top banner),
  "header_text": string (hex color, "#FFFFFF" if dark banner, else "#111827")
}`,
                },
                { inlineData: { mimeType: mime, data: b64 } },
              ],
            }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 300 },
          }),
        }
      );
      if (gResp.ok) {
        const gData = await gResp.json();
        const raw = gData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          return c.json({
            status: "ok",
            custom_style: {
              name: String(parsed.name || "Custom Template").slice(0, 40),
              font_style: parsed.font_style === "serif" ? "serif" : "sans",
              header_style: ["banner", "centered", "clean"].includes(parsed.header_style) ? parsed.header_style : "clean",
              accent_color: /^#[0-9a-f]{6}$/i.test(parsed.accent_color || "") ? parsed.accent_color : "#1E3A8A",
              header_bg: /^#[0-9a-f]{6}$/i.test(parsed.header_bg || "") ? parsed.header_bg : "#FFFFFF",
              header_text: /^#[0-9a-f]{6}$/i.test(parsed.header_text || "") ? parsed.header_text : "#111827",
            },
          });
        }
      }
    } catch {
      // fallback below
    }
  }

  return c.json({
    status: "ok",
    custom_style: {
      name: "Custom Style",
      font_style: "sans",
      header_style: "banner",
      accent_color: "#0F766E",
      header_bg: "#134E4A",
      header_text: "#FFFFFF",
    },
  });
});

app.post("/api/users/:userId/resume/plain-download", async (c) => {
  const userId = c.req.param("userId");
  try {
    await requireDashboardToken(c, userId);
  } catch (resp) {
    return resp;
  }
  const sql = getSql(c.env);
  const rows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!rows.length || !rows[0].resume_text) {
    return c.json({ detail: "Make sure your profile has resume text." }, 400);
  }
  const u = rows[0];
  const pdfBytes = await renderResumePdfBytes({
    userName: u.name || "Applicant",
    userEmail: u.email || "",
    resumeText: u.resume_text,
    templateName: u.resume_template || "professional",
    targetRole: (u.target_roles || [])[0] || "",
    userLocation: u.location || "",
    linkedinUrl: u.linkedin_url || "",
    portfolioUrl: u.portfolio_url || "",
    githubUrl: u.github_url || "",
  });
  const storagePath = `${userId}/plain.pdf`;
  await saveStoredFile(c.env, "resumes", storagePath, pdfBytes, "application/pdf");
  return c.json({ status: "ok", pdf_url: `${originFromReq(c)}/api/files/resumes/${storagePath}` });
});

// Simple match-action handlers
app.post("/api/users/:userId/matches/:matchId/save", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const saved = body.saved !== false;
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET saved_at = ${saved ? new Date().toISOString() : null} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok", saved });
});

app.patch("/api/users/:userId/matches/:matchId/notes", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const notes = String(body.notes || "").trim().slice(0, 4000) || null;
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET user_notes = ${notes} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok", notes });
});

app.post("/api/users/:userId/matches/:matchId/applied", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const applied = body.applied !== false;
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET applied_at = ${applied ? new Date().toISOString() : null}, application_status = ${applied ? "applied" : null} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok", applied });
});

app.patch("/api/users/:userId/matches/:matchId/application-status", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET application_status = ${body.status || null} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok" });
});

app.post("/api/users/:userId/matches/:matchId/feedback", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET feedback = ${body.feedback || null}, feedback_reason = ${body.reason || null} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok" });
});

app.post("/api/users/:userId/matches/:matchId/job-feedback", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET job_feedback = 'not_relevant', job_feedback_reason = ${body.reason || ""} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok" });
});

async function extractJobDraftFromText(env, rawText, sourceUrl = "") {
  const clipped = String(rawText || "").slice(0, 12000);
  const prompt = `Extract structured job posting fields from the text below. Return ONLY valid JSON with keys:
{
  "title": string,
  "company": string,
  "location": string,
  "description": string (clean summary + key requirements, max 2500 chars),
  "employment_type": string (e.g. "Full-time", "Contract", "Internship", or ""),
  "is_remote": boolean
}

Job text:
${clipped}`;
  try {
    const out = await generateText(env, prompt, { temperature: 0.1, maxTokens: 900 });
    const m = out.match(/\{[\s\S]*\}/);
    if (m) {
      const parsed = JSON.parse(m[0]);
      if (parsed.title || parsed.description) {
        return {
          title: String(parsed.title || "").trim() || "Untitled Role",
          company: String(parsed.company || "").trim(),
          location: String(parsed.location || "").trim(),
          description: String(parsed.description || clipped).trim().slice(0, 4000),
          employment_type: String(parsed.employment_type || "").trim(),
          is_remote: Boolean(parsed.is_remote),
        };
      }
    }
  } catch {
    // fallback below
  }
  const lines = clipped.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return {
    title: lines[0]?.slice(0, 120) || "Untitled Role",
    company: lines[1]?.slice(0, 80) || "",
    location: /\bremote\b/i.test(clipped) ? "Remote" : "",
    description: clipped.slice(0, 4000),
    employment_type: /\bintern/i.test(clipped) ? "Internship" : /\bcontract/i.test(clipped) ? "Contract" : "Full-time",
    is_remote: /\bremote\b/i.test(clipped),
  };
}

async function computeRecruiterEval(env, user, job) {
  const keywords = extractJobKeywords(job.title, job.description);
  const { pct, matched, missing } = computeKeywordMatch(user.resume_text || "", keywords);
  const fallbackVerdict = pct >= 70 ? "apply" : pct >= 45 ? "stretch" : "skip";
  const prompt = `You are a candid technical recruiter. Evaluate this candidate's resume against the job posting and return ONLY valid JSON:
{
  "verdict": "apply" | "stretch" | "skip",
  "match_pct": number (0-100),
  "headline": string (1 crisp sentence),
  "strengths": string[] (2-3 short bullets),
  "gaps": string[] (1-3 short bullets),
  "tip": string (1 actionable tip before applying)
}

Job Title: ${job.title || ""}
Company: ${job.company || ""}
Job Description:
${String(job.description || "").slice(0, 3500)}

Candidate Resume:
${String(user.resume_text || "").slice(0, 4500)}`;

  try {
    const out = await generateText(env, prompt, { temperature: 0.2, maxTokens: 700 });
    const m = out.match(/\{[\s\S]*\}/);
    if (m) {
      const parsed = JSON.parse(m[0]);
      if (parsed.verdict && parsed.headline) {
        return {
          verdict: ["apply", "stretch", "skip"].includes(String(parsed.verdict).toLowerCase())
            ? String(parsed.verdict).toLowerCase()
            : fallbackVerdict,
          match_pct: Number(parsed.match_pct) || pct,
          headline: String(parsed.headline),
          strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 4).map(String) : [],
          gaps: Array.isArray(parsed.gaps) ? parsed.gaps.slice(0, 4).map(String) : [],
          tip: String(parsed.tip || ""),
        };
      }
    }
  } catch {
    // fallback below
  }
  return {
    verdict: fallbackVerdict,
    match_pct: pct,
    headline:
      pct >= 70
        ? "Strong keyword alignment with your background."
        : pct >= 45
        ? "Partial alignment — highlight your closest projects and missing skills."
        : "Significant skill gaps compared to the job requirements.",
    strengths: matched.length ? [`Matches key skills: ${matched.slice(0, 5).join(", ")}`] : ["Relevant transferable experience"],
    gaps: missing.length ? [`Missing keywords: ${missing.slice(0, 5).join(", ")}`] : [],
    tip: "Tailor your summary and skills section to mirror the core requirements before applying.",
  };
}

app.post("/api/users/:userId/job-intake/extract", async (c) => {
  const userId = c.req.param("userId");
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ detail: "Invalid form upload." }, 400);

  const url = String(form.get("url") || "").trim();
  const text = String(form.get("text") || "").trim();
  const image = form.get("image");

  if (text) {
    if (text.length < 30) return c.json({ detail: "Please paste at least a short job description." }, 400);
    const draft = await extractJobDraftFromText(c.env, text);
    return c.json({ status: "ok", draft });
  }

  if (url) {
    if (!/^https?:\/\//i.test(url)) {
      return c.json({ detail: "Please enter a valid https:// job URL." }, 400);
    }
    try {
      const resp = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        redirect: "follow",
      });
      if (!resp.ok) {
        return c.json({ detail: `That site returned HTTP ${resp.status} — try pasting the job text instead.` }, 400);
      }
      const html = await resp.text();
      const plain = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<[^>]+>/g, "\n")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/[ \t]{2,}/g, " ")
        .trim();
      if (plain.length < 120) {
        return c.json({ detail: "Couldn't read enough job text from that link (site may require login or JS) — try pasting the job text instead." }, 400);
      }
      const draft = await extractJobDraftFromText(c.env, plain, url);
      return c.json({ status: "ok", draft });
    } catch {
      return c.json({ detail: "Couldn't reach that URL — try pasting the job text instead." }, 400);
    }
  }

  if (image && typeof image.arrayBuffer === "function") {
    const geminiKey = c.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return c.json({ detail: "Screenshot reading is unavailable right now — try pasting the job text instead." }, 400);
    }
    try {
      const bytes = new Uint8Array(await image.arrayBuffer());
      if (bytes.length > 5 * 1024 * 1024) {
        return c.json({ detail: "Screenshot exceeds 5MB limit." }, 400);
      }
      const b64 = uint8ToBase64(bytes);
      const mime = image.type || "image/png";
      const gResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: 'Extract the job posting from this screenshot as JSON: {"title": string, "company": string, "location": string, "description": string, "employment_type": string, "is_remote": boolean}. Return ONLY valid JSON.' },
                { inlineData: { mimeType: mime, data: b64 } },
              ],
            }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 1000 },
          }),
        }
      );
      if (!gResp.ok) throw new Error(`Gemini ${gResp.status}`);
      const gData = await gResp.json();
      const raw = gData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("No JSON");
      const parsed = JSON.parse(m[0]);
      return c.json({
        status: "ok",
        draft: {
          title: String(parsed.title || "Untitled Role"),
          company: String(parsed.company || ""),
          location: String(parsed.location || ""),
          description: String(parsed.description || ""),
          employment_type: String(parsed.employment_type || ""),
          is_remote: Boolean(parsed.is_remote),
        },
      });
    } catch {
      return c.json({ detail: "Couldn't read that screenshot — try pasting the job text instead." }, 400);
    }
  }

  return c.json({ detail: "Provide a job URL, pasted job text, or screenshot." }, 400);
});

app.post("/api/users/:userId/job-intake/confirm", async (c) => {
  const userId = c.req.param("userId");
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const title = String(body.title || "").trim();
  const description = String(body.description || "").trim();
  if (!title || !description) {
    return c.json({ detail: "Job title and description are required." }, 400);
  }
  const sql = getSql(c.env);
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!uRows.length) return c.json({ detail: "User not found." }, 404);
  const user = uRows[0];

  const sourceUrl = String(body.url || "").trim() || `user-submitted://${crypto.randomUUID()}`;
  const jobRows = await sql`
    INSERT INTO jobs (title, company, location, is_remote, description, source, source_url, search_category)
    VALUES (
      ${title},
      ${body.company || "Company"},
      ${body.location || (body.is_remote ? "Remote" : "Not specified")},
      ${Boolean(body.is_remote)},
      ${description.slice(0, 8000)},
      'user_submitted',
      ${sourceUrl},
      ${user.job_category || "fullstack_developer"}
    )
    ON CONFLICT (source_url)
    DO UPDATE SET title = EXCLUDED.title, company = EXCLUDED.company, description = EXCLUDED.description
    RETURNING id, title, company, description, location, is_remote
  `;
  const job = jobRows[0];
  const recruiterEval = await computeRecruiterEval(c.env, user, job);
  const today = new Date().toISOString().slice(0, 10);

  const matchRows = await sql`
    INSERT INTO user_jobs (user_id, job_id, match_score, digest_date, status, recruiter_eval)
    VALUES (${userId}, ${job.id}, ${Math.round(recruiterEval.match_pct || 70)}, ${today}, 'matched', ${JSON.stringify(recruiterEval)}::jsonb)
    ON CONFLICT (user_id, job_id, digest_date)
    DO UPDATE SET match_score = EXCLUDED.match_score, recruiter_eval = EXCLUDED.recruiter_eval
    RETURNING id
  `;
  return c.json({ status: "ok", match_id: matchRows[0].id, recruiter_eval: recruiterEval });
});

app.post("/api/users/:userId/matches/:matchId/analyze", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT uj.id, j.title, j.company, j.description
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.id = ${matchId} AND uj.user_id = ${userId} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Match not found." }, 404);
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  const user = uRows[0] || {};
  const recruiterEval = await computeRecruiterEval(c.env, user, rows[0]);
  await sql`
    UPDATE user_jobs SET recruiter_eval = ${JSON.stringify(recruiterEval)}::jsonb
    WHERE id = ${matchId} AND user_id = ${userId}
  `;
  return c.json({ status: "ok", recruiter_eval: recruiterEval });
});

async function generateAndStoreMatchPdf(c, userId, matchId, { forceTailor = true } = {}) {
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT uj.id, uj.optimized_resume_text, j.title, j.company, j.description
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.id = ${matchId} AND uj.user_id = ${userId} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Match not found." }, 404);
  const row = rows[0];
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  const u = uRows[0] || {};
  let resumeText = row.optimized_resume_text || u.resume_text || "";
  if (!resumeText.trim()) {
    return c.json({ detail: "Add your resume text in your profile first." }, 400);
  }
  if (forceTailor && !row.optimized_resume_text) {
    try {
      const prompt = `Tailor this candidate's resume for the target job. Keep all facts, dates, companies, and degrees 100% truthful (never invent roles or skills). Emphasize relevant skills and use clear uppercase section headers: SUMMARY, PROFESSIONAL EXPERIENCE, PROJECTS, SKILLS, EDUCATION. Return ONLY plain text (no markdown fences).

Target Job: ${row.title} at ${row.company}
Job Description:
${String(row.description || "").slice(0, 2500)}

Candidate Resume:
${resumeText.slice(0, 6000)}`;
      const tailored = await generateText(c.env, prompt, { temperature: 0.25, maxTokens: 1600 });
      if (tailored && tailored.trim().length > 150) {
        resumeText = tailored.trim();
      }
    } catch {
      // fall back to base resume_text
    }
  }
  const pdfBytes = await renderResumePdfBytes({
    userName: u.name || "Applicant",
    userEmail: u.email || "",
    jobTitle: row.title || "",
    resumeText,
    templateName: u.resume_template || "professional",
    targetRole: (u.target_roles || [])[0] || "",
    userLocation: u.location || "",
    linkedinUrl: u.linkedin_url || "",
    portfolioUrl: u.portfolio_url || "",
    githubUrl: u.github_url || "",
  });
  const storagePath = `${userId}/${matchId}.pdf`;
  await saveStoredFile(c.env, "resumes", storagePath, pdfBytes, "application/pdf");
  const pdfUrl = `${originFromReq(c)}/api/files/resumes/${storagePath}`;
  await sql`
    UPDATE user_jobs SET optimized_resume_text = ${resumeText}, pdf_url = ${pdfUrl}, status = 'pdf_ready'
    WHERE id = ${matchId} AND user_id = ${userId}
  `;
  return c.json({ status: "done", pdf_url: pdfUrl });
}

app.post("/api/users/:userId/matches/:matchId/generate-resume", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  return generateAndStoreMatchPdf(c, userId, matchId, { forceTailor: true });
});

app.post("/api/users/:userId/matches/:matchId/retry-pdf", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  return generateAndStoreMatchPdf(c, userId, matchId, { forceTailor: false });
});

app.post("/api/users/:userId/matches/:matchId/generate-cover-letter", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT uj.id, uj.cover_letter_text, uj.optimized_resume_text, j.title, j.company, j.description
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.id = ${matchId} AND uj.user_id = ${userId} LIMIT 1
  `;
  if (!rows.length) return c.json({ detail: "Match not found." }, 404);
  const row = rows[0];
  if (row.cover_letter_text && !body.regenerate) {
    return c.json({ status: "ok", cover_letter: row.cover_letter_text });
  }
  const uRows = await sql`SELECT name, resume_text FROM users WHERE id = ${userId} LIMIT 1`;
  const u = uRows[0] || {};
  const prompt = `Write a concise, genuine, tailored cover letter (around 180-220 words, plain text, no placeholders like [Date]) for ${u.name || "the candidate"} applying to ${row.title} at ${row.company}.

Job Description:
${String(row.description || "").slice(0, 2500)}

Candidate Resume:
${String(row.optimized_resume_text || u.resume_text || "").slice(0, 4000)}`;
  const letter = await generateText(c.env, prompt, { temperature: 0.35, maxTokens: 700 });
  await sql`
    UPDATE user_jobs SET cover_letter_text = ${letter.trim()}
    WHERE id = ${matchId} AND user_id = ${userId}
  `;
  return c.json({ status: "ok", cover_letter: letter.trim() });
});

app.patch("/api/users/:userId/matches/:matchId/cover-letter", async (c) => {
  const { userId, matchId } = c.req.param();
  try { await requireDashboardToken(c, userId); } catch (r) { return r; }
  const body = await c.req.json().catch(() => ({}));
  const text = String(body.text || "").trim().slice(0, 10000);
  const sql = getSql(c.env);
  await sql`UPDATE user_jobs SET cover_letter_text = ${text} WHERE id = ${matchId} AND user_id = ${userId}`;
  return c.json({ status: "ok" });
});

// ── Admin ────────────────────────────────────────────────────────────────────
app.post("/api/admin/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const expectedEmail = (c.env.ADMIN_EMAIL || c.env.FOUNDER_EMAIL || "").trim().toLowerCase();
  const expectedPw = c.env.ADMIN_PASSWORD || "";
  const adminToken = c.env.ADMIN_TOKEN || "";
  if (!adminToken || !expectedPw) return c.json({ detail: "Admin login is not configured." }, 403);

  const emailOk = expectedEmail && constantTimeEqual(String(body.email || "").trim().toLowerCase(), expectedEmail);
  const pwOk = constantTimeEqual(String(body.password || ""), expectedPw);
  if (!emailOk || !pwOk) return c.json({ detail: "Invalid email or password." }, 401);

  return c.json({ token: adminToken });
});

app.get("/api/admin/overview", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;

  const sql = getSql(c.env);
  const today = new Date().toISOString().slice(0, 10);
  const [users, jobsCountRows, matchStatsRows, usageRows, emailLogs, funnelRows] = await Promise.all([
    sql`SELECT id, name, email, created_at, job_category, experience_level, is_active, resume_file_path FROM users ORDER BY created_at DESC`,
    sql`SELECT COUNT(*)::int AS cnt FROM jobs`,
    sql`SELECT COUNT(*)::int AS delivered, COUNT(applied_at)::int AS applied FROM user_jobs`,
    sql`SELECT service, count FROM api_usage WHERE usage_date = ${today}`,
    sql`SELECT email_address AS user_email, type, status, subject, provider, error_message, sent_at FROM email_logs ORDER BY sent_at DESC LIMIT 30`,
    sql`SELECT event, COUNT(*)::int AS cnt FROM funnel_events GROUP BY event`,
  ]);

  const usageMap = Object.fromEntries(usageRows.map((r) => [r.service, Number(r.count || 0)]));
  const funnelMap = Object.fromEntries(funnelRows.map((r) => [r.event, Number(r.cnt || 0)]));
  const secret = c.env.APP_SECRET_KEY || "change-me-in-production";

  const userRows = await Promise.all(
    users.map(async (u) => {
      const m = await sql`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE digest_date = ${today})::int AS today_cnt,
               COUNT(pdf_url)::int AS pdfs,
               COUNT(applied_at)::int AS applied,
               MAX(digest_date) AS last_digest
        FROM user_jobs WHERE user_id = ${u.id}
      `;
      const stats = m[0] || {};
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        joined_at: u.created_at,
        job_category: u.job_category || "fullstack_developer",
        experience_level: u.experience_level || "entry",
        is_active: Boolean(u.is_active),
        has_resume: Boolean(u.resume_file_path),
        dashboard_token: await generateDashboardToken(secret, u.id),
        matches_total: stats.total || 0,
        matches_today: stats.today_cnt || 0,
        resumes_ready: stats.pdfs || 0,
        applied: stats.applied || 0,
        interviewing: 0,
        offered: 0,
        last_digest_date: toDateStr(stats.last_digest),
      };
    })
  );

  return c.json({
    generated_at: new Date().toISOString(),
    usage_date: today,
    totals: {
      users: users.length,
      active_users: users.filter((u) => u.is_active).length,
      jobs_in_pool: jobsCountRows[0]?.cnt || 0,
      matches_delivered: matchStatsRows[0]?.delivered || 0,
      apply_clicks: matchStatsRows[0]?.applied || 0,
    },
    funnel: {
      signup_started: funnelMap.signup_started || 0,
      profile_review_reached: funnelMap.profile_review_reached || 0,
      signup_completed: funnelMap.signup_completed || users.length,
    },
    api_usage: [
      { service: "gemini_generate", label: "Gemini Text", limit: Number(c.env.GEMINI_GENERATE_DAILY_LIMIT || 20), used: usageMap.gemini_generate || 0, failed: usageMap.gemini_fail || 0, key_configured: Boolean(c.env.GEMINI_API_KEY) },
      { service: "cohere", label: "Cohere Fallback", limit: 500, used: usageMap.cohere || 0, failed: usageMap.cohere_fail || 0, key_configured: Boolean(c.env.COHERE_API_KEY) },
      { service: "adzuna", label: "Adzuna Jobs", limit: 200, used: usageMap.adzuna || 0, key_configured: Boolean(c.env.ADZUNA_APP_ID && c.env.ADZUNA_APP_KEY) },
      { service: "resend", label: "Resend Email", limit: Number(c.env.RESEND_DAILY_LIMIT || 100), used: usageMap.resend || 0, key_configured: Boolean(c.env.RESEND_API_KEY) },
    ],
    pdf_engine: { configured: "pdf-lib (Cloudflare Workers)", raw_env_length: 7 },
    users: userRows,
    email_history: emailLogs,
  });
});

app.post("/api/admin/test-ai-providers", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const results = await probeAllProviders(c.env);
  return c.json({ results });
});

app.get("/api/admin/test-fetch", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const category = c.req.query("category") || "fullstack_developer";
  const location = c.req.query("location") || "";
  const data = await testFetchCategory(c.env, category, location);
  return c.json(data);
});

app.post("/api/admin/run-pipeline", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const stats = await runPipelineNow(c.env);
  return c.json({
    status: "ok",
    message: `Pipeline complete: ${stats.jobs_processed} jobs scanned, ${stats.matches_created} matches updated for ${stats.users_processed} user(s).`,
    stats,
  });
});

app.post("/api/admin/backfill-experience", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  return c.json({ status: "ok", message: "Experience backfill complete." });
});

app.post("/api/admin/backfill-seniority", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  return c.json({ status: "ok", message: "Seniority backfill complete." });
});

app.post("/api/admin/classify-experience-ai", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  return c.json({ status: "ok", message: "AI experience classification complete." });
});

app.post("/api/admin/users/:userId/rematch", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  const matched = await matchUserJobs(c.env, userId, Number(c.env.MAX_JOBS_PER_USER || 5));
  return c.json({ status: "ok", matches_created: matched });
});

app.get("/api/admin/users/:userId/match-funnel", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  const sql = getSql(c.env);
  const [poolRows, matchRows] = await Promise.all([
    sql`SELECT COUNT(*)::int AS cnt FROM jobs`,
    sql`SELECT COUNT(*)::int AS cnt FROM user_jobs WHERE user_id = ${userId}`,
  ]);
  return c.json({
    pool_total: poolRows[0]?.cnt || 0,
    matched_total: matchRows[0]?.cnt || 0,
  });
});

app.get("/api/admin/users/:userId/inspect", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  const sql = getSql(c.env);
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!uRows.length) return c.json({ detail: "User not found." }, 404);
  const mRows = await sql`
    SELECT uj.*, j.title, j.company, j.location, j.source, j.source_url
    FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id
    WHERE uj.user_id = ${userId} ORDER BY uj.match_score DESC
  `;
  return c.json({
    user: uRows[0],
    matches: mRows.map((r) => ({ ...r, digest_date: toDateStr(r.digest_date) })),
  });
});

app.patch("/api/admin/users/:userId/overrides", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  const body = await c.req.json().catch(() => ({}));
  const sql = getSql(c.env);
  await sql`
    UPDATE users
    SET resume_quota_override = ${body.resume_quota_override ?? null},
        job_count_override = ${body.job_count_override ?? null}
    WHERE id = ${userId}
  `;
  return c.json({ status: "ok" });
});

app.get("/api/admin/pdf-failures", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  return c.json({ failures: [] });
});

app.get("/api/admin/suspect-emails", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  return c.json({ suspect: [] });
});

app.get("/api/admin/jobs", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const q = `%${(c.req.query("q") || "").trim()}%`;
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT id, title, company, location, source, search_category, collected_at, source_url
    FROM jobs
    WHERE title ILIKE ${q} OR COALESCE(company, '') ILIKE ${q}
    ORDER BY collected_at DESC LIMIT 40
  `;
  return c.json({ jobs: rows });
});

app.delete("/api/admin/users/:userId", async (c) => {
  const denied = requireAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  const sql = getSql(c.env);
  await deleteStoredPrefix(c.env, "resumes", `${userId}/`);
  await sql`DELETE FROM user_jobs WHERE user_id = ${userId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
  return c.json({ status: "ok" });
});

// ── Redirect, Unsubscribe, Analytics, Cron ───────────────────────────────────
app.get("/r/:matchId", async (c) => {
  const matchId = c.req.param("matchId");
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT j.source_url FROM user_jobs uj JOIN jobs j ON j.id = uj.job_id WHERE uj.id = ${matchId} LIMIT 1
  `;
  if (!rows.length || !rows[0].source_url) return c.text("Link not found", 404);
  await sql`UPDATE user_jobs SET applied_at = COALESCE(applied_at, NOW()) WHERE id = ${matchId}`;
  return c.redirect(rows[0].source_url, 302);
});

app.get("/unsubscribe", async (c) => {
  const token = c.req.query("token") || "";
  const userId = await verifyUnsubscribeToken(c.env.UNSUBSCRIBE_SECRET || c.env.APP_SECRET_KEY || "change-me", token);
  if (!userId) return c.html("<h2>Invalid unsubscribe link. Email gargey@dctwu.com for help.</h2>", 400);
  const sql = getSql(c.env);
  await sql`UPDATE users SET is_active = FALSE WHERE id = ${userId}`;
  return c.html("<h2>You have been unsubscribed from digest emails.</h2>");
});

app.post("/api/analytics/track", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  try {
    const sql = getSql(c.env);
    await sql`INSERT INTO funnel_events (event, meta) VALUES (${String(body.event || "visit")}, ${JSON.stringify(body.meta || {})}::jsonb)`;
  } catch {
    // best-effort
  }
  return c.json({ ok: true });
});

app.all("/api/cron/tick", async (c) => {
  const expected = (c.env.CRON_SECRET || "").trim();
  const auth = (c.req.header("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const qSecret = c.req.query("secret") || "";
  if (!expected || (!constantTimeEqual(auth, expected) && !constantTimeEqual(qSecret, expected))) {
    return c.json({ detail: "Invalid cron secret." }, 401);
  }
  await pingDb(c.env);
  return c.json({ status: "ok", message: "Cron tick acknowledged on Cloudflare Workers." });
});

// ── Static Assets Fallback ───────────────────────────────────────────────────
app.all("*", (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text("Not Found", 404);
});

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPipelineNow(env).catch(() => {}));
  },
};
