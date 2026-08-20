import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authAttempts } from "@/db/schema";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function attemptKey(request: Request, email: string) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const input = encoder.encode(`login\0${ip}\0${email}`);
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
}

export async function checkLoginLimit(request: Request, email: string) {
  const key = await attemptKey(request, email);
  const now = Date.now();
  const [row] = await getDb().select().from(authAttempts).where(eq(authAttempts.key, key)).limit(1);
  if (!row || row.windowStartedAt + WINDOW_MS <= now) return { allowed: true, key, retryAfter: 0 };
  if (row.blockedUntil > now) {
    return { allowed: false, key, retryAfter: Math.max(1, Math.ceil((row.blockedUntil - now) / 1000)) };
  }
  return { allowed: true, key, retryAfter: 0 };
}

export async function recordLoginFailure(key: string) {
  const db = getDb();
  const now = Date.now();
  const [row] = await db.select().from(authAttempts).where(eq(authAttempts.key, key)).limit(1);
  const expired = !row || row.windowStartedAt + WINDOW_MS <= now;
  const attempts = expired ? 1 : row.attempts + 1;
  const values = {
    key,
    attempts,
    windowStartedAt: expired ? now : (row?.windowStartedAt ?? now),
    blockedUntil: attempts >= MAX_ATTEMPTS ? now + WINDOW_MS : 0,
    updatedAt: now,
  };
  await db.insert(authAttempts).values(values).onConflictDoUpdate({ target: authAttempts.key, set: values });
}

export async function clearLoginFailures(key: string) {
  await getDb().delete(authAttempts).where(eq(authAttempts.key, key));
}
