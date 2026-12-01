const enc = new TextEncoder();

async function hmacSignHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret || "change-me-in-production"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function generateDashboardToken(secret, userId) {
  const sig = (await hmacSignHex(secret, `dash:${userId}`)).slice(0, 32);
  return `${userId}.${sig}`;
}

export async function verifyDashboardToken(secret, token) {
  if (!token || !token.includes(".")) return null;
  const [userId, sig] = token.split(".", 2);
  if (!userId || !sig) return null;
  const expected = (await hmacSignHex(secret, `dash:${userId}`)).slice(0, 32);
  return constantTimeEqual(sig, expected) ? userId : null;
}

export async function generateFileToken(secret, bucket, path, expSeconds = 3600) {
  const exp = Math.floor(Date.now() / 1000) + expSeconds;
  const sig = (await hmacSignHex(secret, `file:${bucket}:${path}:${exp}`)).slice(0, 32);
  return `${exp}.${sig}`;
}

export async function verifyFileToken(secret, bucket, path, token) {
  if (!token || !token.includes(".")) return false;
  const [expStr, sig] = token.split(".", 2);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = (await hmacSignHex(secret, `file:${bucket}:${path}:${exp}`)).slice(0, 32);
  return constantTimeEqual(sig, expected);
}

export async function generateUnsubscribeToken(secret, userId) {
  const sig = (await hmacSignHex(secret, `unsub:${userId}`)).slice(0, 32);
  return `${userId}.${sig}`;
}

export async function verifyUnsubscribeToken(secret, token) {
  if (!token || !token.includes(".")) return null;
  const [userId, sig] = token.split(".", 2);
  if (!userId || !sig) return null;
  const expected = (await hmacSignHex(secret, `unsub:${userId}`)).slice(0, 32);
  return constantTimeEqual(sig, expected) ? userId : null;
}
