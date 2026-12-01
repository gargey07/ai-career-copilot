import { getSql, checkBudget } from "./db.js";

export async function sendEmail(env, { toEmail, subject, html, userId = null, emailType = "transactional" }) {
  const apiKey = (env.RESEND_API_KEY || "").trim();
  const fromEmail = env.EMAIL_FROM && !env.EMAIL_FROM.includes("example.com") ? env.EMAIL_FROM : "onboarding@resend.dev";
  const fromName = env.EMAIL_FROM_NAME || "AI Career Copilot";

  let status = "failed";
  let provider = "resend";
  let errorMsg = null;

  if (!apiKey) {
    errorMsg = "RESEND_API_KEY not configured";
  } else {
    const okBudget = await checkBudget(env, "resend", Number(env.RESEND_DAILY_LIMIT || 100));
    if (!okBudget) {
      errorMsg = "Resend daily budget exhausted";
    } else {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: `${fromName} <${fromEmail}>`,
            to: [toEmail],
            subject,
            html,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          status = "sent";
          errorMsg = data.id ? `resend id=${data.id}` : "resend accepted";
        } else {
          errorMsg = data.message || `Resend HTTP ${res.status}`;
        }
      } catch (err) {
        errorMsg = String(err?.message || err);
      }
    }
  }

  try {
    const sql = getSql(env);
    await sql`
      INSERT INTO email_logs (user_id, email_address, type, status, subject, provider, error_message)
      VALUES (${userId}, ${toEmail}, ${emailType}, ${status}, ${subject}, ${provider}, ${errorMsg})
    `;
  } catch {
    // best-effort logging
  }

  return { ok: status === "sent", detail: errorMsg };
}
