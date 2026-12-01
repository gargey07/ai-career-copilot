import { checkBudget, recordUsageEvent } from "./db.js";

async function callGeminiText(env, prompt, temperature = 0.3) {
  const key = (env.GEMINI_API_KEY || "").trim();
  if (!key) throw new Error("GEMINI_API_KEY missing");
  const ok = await checkBudget(env, "gemini_generate", Number(env.GEMINI_GENERATE_DAILY_LIMIT || 20));
  if (!ok) throw new Error("Gemini generate_text daily budget exhausted");

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature },
      }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  }
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned empty text");
  return text.trim();
}

async function callCohereText(env, prompt, temperature = 0.3) {
  const key = (env.COHERE_API_KEY || "").trim();
  if (!key) throw new Error("COHERE_API_KEY missing");
  const ok = await checkBudget(env, "cohere", Number(env.COHERE_DAILY_LIMIT || 500));
  if (!ok) throw new Error("Cohere daily budget exhausted");

  const model = env.COHERE_MODEL || "command-r-plus-08-2024";
  const res = await fetch("https://api.cohere.ai/compatibility/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || `Cohere HTTP ${res.status}`);
  }
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Cohere returned empty text");
  return text.trim();
}

async function callOpenAIText(env, prompt, temperature = 0.3) {
  const key = (env.OPENAI_API_KEY || "").trim();
  if (!key) throw new Error("OPENAI_API_KEY missing");
  const ok = await checkBudget(env, "openai", Number(env.OPENAI_DAILY_LIMIT || 50));
  if (!ok) throw new Error("OpenAI daily budget exhausted");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      temperature,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `OpenAI HTTP ${res.status}`);
  }
  return (data?.choices?.[0]?.message?.content || "").trim();
}

export async function generateText(env, prompt, tempOrOpts = 0.3) {
  const temperature =
    typeof tempOrOpts === "object" && tempOrOpts !== null
      ? Number(tempOrOpts.temperature ?? 0.3)
      : Number(tempOrOpts ?? 0.3);
  const providers = [];
  if (env.GEMINI_API_KEY) providers.push({ name: "gemini", fn: () => callGeminiText(env, prompt, temperature) });
  if (env.COHERE_API_KEY) providers.push({ name: "cohere", fn: () => callCohereText(env, prompt, temperature) });
  if (env.OPENAI_API_KEY) providers.push({ name: "openai", fn: () => callOpenAIText(env, prompt, temperature) });

  let lastErr;
  for (const p of providers) {
    try {
      return await p.fn();
    } catch (err) {
      await recordUsageEvent(env, `${p.name}_fail`);
      lastErr = err;
    }
  }
  throw lastErr || new Error("No AI providers configured.");
}

export async function embedText(env, text) {
  const key = (env.GEMINI_API_KEY || "").trim();
  if (!key) return null;
  const ok = await checkBudget(env, "gemini_embed", Number(env.GEMINI_EMBED_DAILY_LIMIT || 500));
  if (!ok) return null;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: { parts: [{ text: (text || "").slice(0, 8000) }] },
        outputDimensionality: 768,
      }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return null;
  return data?.embedding?.values || null;
}

export async function probeAllProviders(env) {
  const checks = [];
  if (env.GEMINI_API_KEY) {
    checks.push(
      callGeminiText(env, "Reply with the single word OK.", 0)
        .then((d) => ({ provider: "gemini", ok: true, detail: d.slice(0, 80) }))
        .catch((e) => ({ provider: "gemini", ok: false, detail: String(e?.message || e).slice(0, 240) }))
    );
  }
  if (env.COHERE_API_KEY) {
    checks.push(
      callCohereText(env, "Reply with the single word OK.", 0)
        .then((d) => ({ provider: "cohere", ok: true, detail: d.slice(0, 80) }))
        .catch((e) => ({ provider: "cohere", ok: false, detail: String(e?.message || e).slice(0, 240) }))
    );
  }
  if (env.OPENAI_API_KEY) {
    checks.push(
      callOpenAIText(env, "Reply with the single word OK.", 0)
        .then((d) => ({ provider: "openai", ok: true, detail: d.slice(0, 80) }))
        .catch((e) => ({ provider: "openai", ok: false, detail: String(e?.message || e).slice(0, 240) }))
    );
  }
  if (!checks.length) {
    return [{ provider: "none", ok: false, detail: "No AI keys configured." }];
  }
  return Promise.all(checks);
}
