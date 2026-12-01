import { getSql, checkBudget } from "./db.js";
import { sendEmail } from "./email.js";
import { generateDashboardToken } from "./auth.js";

const CATEGORY_QUERIES = {
  ui_ux_designer: ["UI UX Designer", "Product Designer", "UX Researcher"],
  frontend_developer: ["Frontend Developer", "React Developer", "Next.js Developer"],
  backend_developer: ["Backend Developer", "Python Developer", "Node.js Developer"],
  fullstack_developer: ["Full Stack Developer", "Software Engineer", "TypeScript Developer"],
  data_science: ["Data Scientist", "Data Analyst", "Machine Learning Engineer"],
  product_manager: ["Product Manager", "Associate Product Manager"],
  devops: ["DevOps Engineer", "Cloud Engineer", "Site Reliability Engineer"],
};

export async function fetchAdzunaJobs(env, query, country = "in", where = null, maxResults = 10) {
  const appId = (env.ADZUNA_APP_ID || "").trim();
  const appKey = (env.ADZUNA_APP_KEY || "").trim();
  if (!appId || !appKey) return { jobs: [], error: "ADZUNA_APP_ID / ADZUNA_APP_KEY not set" };

  const ok = await checkBudget(env, "adzuna", Number(env.ADZUNA_DAILY_LIMIT || 200));
  if (!ok) return { jobs: [], error: "Adzuna daily budget exhausted" };

  const params = new URLSearchParams({
    app_id: appId,
    app_key: appKey,
    results_per_page: String(maxResults),
    what: query,
  });
  if (where) params.set("where", where);

  const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/1?${params.toString()}`;
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { jobs: [], error: `Adzuna HTTP ${res.status}` };
  }

  const jobs = (data.results || []).map((r) => ({
    title: r.title || "Untitled",
    company: r.company?.display_name || "Unknown",
    location: r.location?.display_name || "India",
    is_remote: /remote/i.test(`${r.title || ""} ${r.location?.display_name || ""}`),
    description: r.description || "",
    source: "adzuna",
    source_url: r.redirect_url || `adzuna_${r.id}`,
    salary_min: r.salary_min || null,
    salary_max: r.salary_max || null,
    currency: country === "in" ? "INR" : "USD",
  }));
  return { jobs, error: null };
}

export async function fetchRemotiveJobs(query, limit = 10) {
  try {
    const res = await fetch(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(query)}&limit=${limit}`);
    if (!res.ok) return { jobs: [], error: `Remotive HTTP ${res.status}` };
    const data = await res.json().catch(() => ({}));
    const jobs = (data.jobs || []).slice(0, limit).map((r) => ({
      title: r.title || "Untitled",
      company: r.company_name || "Unknown",
      location: r.candidate_required_location || "Remote",
      is_remote: true,
      description: String(r.description || "").replace(/<[^>]+>/g, " ").slice(0, 4000),
      source: "remotive",
      source_url: r.url || `remotive_${r.id}`,
      salary_min: null,
      salary_max: null,
      currency: null,
    }));
    return { jobs, error: null };
  } catch (e) {
    return { jobs: [], error: String(e?.message || e) };
  }
}

export async function fetchJobicyJobs(query, limit = 10) {
  try {
    const res = await fetch(`https://jobicy.com/api/v2/remote-jobs?count=${limit}&tag=${encodeURIComponent(query.split(" ")[0])}`);
    if (!res.ok) return { jobs: [], error: `Jobicy HTTP ${res.status}` };
    const data = await res.json().catch(() => ({}));
    const jobs = (data.jobs || []).slice(0, limit).map((r) => ({
      title: r.jobTitle || "Untitled",
      company: r.companyName || "Unknown",
      location: r.jobGeo || "Remote",
      is_remote: true,
      description: String(r.jobExcerpt || r.jobDescription || "").replace(/<[^>]+>/g, " ").slice(0, 4000),
      source: "jobicy",
      source_url: r.url || `jobicy_${r.id}`,
      salary_min: null,
      salary_max: null,
      currency: null,
    }));
    return { jobs, error: null };
  } catch (e) {
    return { jobs: [], error: String(e?.message || e) };
  }
}

export async function testFetchCategory(env, category = "fullstack_developer", location = "") {
  const queries = CATEGORY_QUERIES[category] || [category.replace(/_/g, " ")];
  const where = location && !/remote/i.test(location) ? location : null;
  const country = /us|usa|san francisco|new york/i.test(location) ? "us" : /uk|london/i.test(location) ? "gb" : "in";

  const results = [];
  for (const q of queries) {
    const [adz, rem, jobicy] = await Promise.all([
      fetchAdzunaJobs(env, q, country, where, 5),
      fetchRemotiveJobs(q, 5),
      fetchJobicyJobs(q, 5),
    ]);
    const combined = [...adz.jobs, ...rem.jobs, ...jobicy.jobs];
    results.push({
      query: q,
      adzuna_count: adz.jobs.length,
      adzuna_error: adz.error,
      remotive_count: rem.jobs.length,
      jobicy_count: jobicy.jobs.length,
      total_fetched: combined.length,
      kept_count: combined.length,
      sample_titles: combined.slice(0, 6).map((j) => `${j.title} @ ${j.company} (${j.source})`),
    });
  }
  return { category, location: location || "default (in + remote)", results };
}

function scoreJobForUser(job, user) {
  const userTerms = [
    ...(user.target_roles || []),
    ...(user.skills || []),
    ...(user.tools || []),
  ]
    .map((s) => String(s || "").toLowerCase().trim())
    .filter((s) => s.length >= 2);

  if (!userTerms.length) return 65;
  const hay = `${job.title || ""} ${job.description || ""}`.toLowerCase();
  const titleLower = (job.title || "").toLowerCase();

  let hits = 0;
  let titleHits = 0;
  for (const term of userTerms) {
    if (hay.includes(term)) hits++;
    if (titleLower.includes(term)) titleHits++;
  }
  const base = Math.round((hits / Math.min(userTerms.length, 10)) * 70) + Math.min(titleHits * 12, 28);
  return Math.min(98, Math.max(40, base));
}

export async function matchUserJobs(env, userId, limit = 10) {
  const sql = getSql(env);
  const uRows = await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
  if (!uRows.length) return 0;
  const user = uRows[0];

  const pool = await sql`
    SELECT id, title, company, description, location, is_remote, source
    FROM jobs
    ORDER BY collected_at DESC
    LIMIT 150
  `;
  const today = new Date().toISOString().slice(0, 10);

  const scored = pool
    .map((j) => ({ job: j, score: scoreJobForUser(j, user) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  let inserted = 0;
  for (const item of scored) {
    await sql`
      INSERT INTO user_jobs (user_id, job_id, match_score, digest_date, status)
      VALUES (${userId}, ${item.job.id}, ${item.score}, ${today}, 'matched')
      ON CONFLICT (user_id, job_id)
      DO UPDATE SET match_score = EXCLUDED.match_score, digest_date = EXCLUDED.digest_date
    `;
    inserted++;
  }
  return inserted;
}

export async function runPipelineNow(env) {
  const sql = getSql(env);
  const users = await sql`SELECT id, email, name, job_category, preferred_locations FROM users WHERE is_active = TRUE`;
  const categories = [...new Set(users.map((u) => u.job_category || "fullstack_developer"))];
  if (!categories.length) categories.push("fullstack_developer");

  let totalStored = 0;
  for (const cat of categories) {
    const queries = (CATEGORY_QUERIES[cat] || [cat.replace(/_/g, " ")]).slice(0, 2);
    for (const q of queries) {
      const [adz, rem, jobicy] = await Promise.all([
        fetchAdzunaJobs(env, q, "in", null, 8),
        fetchRemotiveJobs(q, 5),
        fetchJobicyJobs(q, 5),
      ]);
      for (const j of [...adz.jobs, ...rem.jobs, ...jobicy.jobs]) {
        if (!j.source_url) continue;
        await sql`
          INSERT INTO jobs (title, company, location, is_remote, description, source, source_url, salary_min, salary_max, currency, search_category)
          VALUES (${j.title}, ${j.company}, ${j.location}, ${j.is_remote}, ${j.description}, ${j.source}, ${j.source_url}, ${j.salary_min}, ${j.salary_max}, ${j.currency}, ${cat})
          ON CONFLICT (source_url) DO NOTHING
        `;
        totalStored++;
      }
    }
  }

  let totalMatched = 0;
  for (const u of users) {
    totalMatched += await matchUserJobs(env, u.id, Number(env.MAX_JOBS_PER_USER || 5));
  }

  return { jobs_processed: totalStored, matches_created: totalMatched, users_processed: users.length };
}
