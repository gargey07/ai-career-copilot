import { neon } from "@neondatabase/serverless";

export function getSql(env) {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL secret is not configured on Cloudflare Worker.");
  }
  return neon(env.DATABASE_URL);
}

export async function pingDb(env) {
  const sql = getSql(env);
  await sql`SELECT 1`;
}

export async function saveStoredFile(env, bucket, path, bytes, contentType = "application/pdf") {
  const sql = getSql(env);
  const b64 = uint8ToBase64(bytes);
  const sizeBytes = bytes?.byteLength ?? bytes?.length ?? 0;
  await sql`
    INSERT INTO stored_files (bucket, path, content_type, data, size_bytes)
    VALUES (${bucket}, ${path}, ${contentType}, decode(${b64}, 'base64'), ${sizeBytes})
    ON CONFLICT (bucket, path)
    DO UPDATE SET content_type = EXCLUDED.content_type, data = EXCLUDED.data, size_bytes = EXCLUDED.size_bytes, created_at = NOW()
  `;
}

export async function getStoredFile(env, bucket, path) {
  const sql = getSql(env);
  const rows = await sql`
    SELECT content_type, encode(data, 'base64') AS b64
    FROM stored_files
    WHERE bucket = ${bucket} AND path = ${path}
    LIMIT 1
  `;
  if (!rows.length) return null;
  return {
    contentType: rows[0].content_type || "application/octet-stream",
    bytes: base64ToUint8(rows[0].b64),
  };
}

export async function deleteStoredFile(env, bucket, path) {
  const sql = getSql(env);
  await sql`DELETE FROM stored_files WHERE bucket = ${bucket} AND path = ${path}`;
}

export async function deleteStoredPrefix(env, bucket, prefix) {
  const sql = getSql(env);
  await sql`DELETE FROM stored_files WHERE bucket = ${bucket} AND path LIKE ${prefix + "%"}`;
}

export async function checkBudget(env, service, dailyLimit, amount = 1) {
  if (!dailyLimit || dailyLimit <= 0) return true;
  try {
    const sql = getSql(env);
    const today = new Date().toISOString().slice(0, 10);
    const rows = await sql`
      SELECT count FROM api_usage WHERE service = ${service} AND usage_date = ${today} LIMIT 1
    `;
    const used = rows.length ? Number(rows[0].count || 0) : 0;
    if (used + amount > dailyLimit) return false;
    await sql`
      INSERT INTO api_usage (service, usage_date, count)
      VALUES (${service}, ${today}, ${amount})
      ON CONFLICT (service, usage_date)
      DO UPDATE SET count = api_usage.count + ${amount}
    `;
    return true;
  } catch {
    return true;
  }
}

export async function recordUsageEvent(env, service, amount = 1) {
  try {
    const sql = getSql(env);
    const today = new Date().toISOString().slice(0, 10);
    await sql`
      INSERT INTO api_usage (service, usage_date, count)
      VALUES (${service}, ${today}, ${amount})
      ON CONFLICT (service, usage_date)
      DO UPDATE SET count = api_usage.count + ${amount}
    `;
  } catch {
    // best effort
  }
}

export function uint8ToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
