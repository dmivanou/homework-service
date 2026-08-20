import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, teachers } from "@/db/schema";

const COOKIE = "proveryai_session";
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomToken(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function sha256(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

async function derivePassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations: 310_000 }, key, 256);
  return base64url(new Uint8Array(bits));
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let i = 0; i < left.length; i++) result |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return result === 0;
}

export async function makePassword(password: string) {
  const salt = randomToken(18);
  return { salt, hash: await derivePassword(password, salt) };
}

export async function verifyPassword(password: string, salt: string, expected: string) {
  return constantTimeEqual(await derivePassword(password, salt), expected);
}

function parseCookie(request: Request) {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export async function createSession(request: Request, teacherId: string) {
  const token = randomToken();
  const id = await sha256(token);
  const now = Date.now();
  await getDb().insert(sessions).values({ id, teacherId, createdAt: now, expiresAt: now + SESSION_SECONDS * 1000 });
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}${secure}`;
}

export async function clearSession(request: Request) {
  const token = parseCookie(request);
  if (token) await getDb().delete(sessions).where(eq(sessions.id, await sha256(token)));
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

export async function getTeacher(request: Request) {
  const token = parseCookie(request);
  if (!token) return null;
  const id = await sha256(token);
  const row = await getDb().select({ id: teachers.id, email: teachers.email, name: teachers.name })
    .from(sessions).innerJoin(teachers, eq(sessions.teacherId, teachers.id))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, Date.now()))).limit(1);
  return row[0] ?? null;
}
