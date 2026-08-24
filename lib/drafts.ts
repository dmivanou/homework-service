export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function newResumeToken() {
  return `${crypto.randomUUID().replaceAll("-", "")}${crypto.randomUUID().replaceAll("-", "")}`;
}

export function validResumeToken(value: string) {
  return /^[0-9a-f]{64}$/iu.test(value);
}

export async function hashResumeToken(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

