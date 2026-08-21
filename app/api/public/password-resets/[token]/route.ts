import { getD1 } from "@/db";
import { error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, makePassword } from "@/lib/auth";
import { tokenHash } from "@/lib/ids";

type Context = { params: Promise<{ token: string }> };
type ResetRow = { id: string; teacher_id: string; email: string; name: string; expires_at: number };
type Body = { password?: string };

async function validReset(token: string) {
  return getD1().prepare(`
    SELECT r.id, r.teacher_id, t.email, t.name, r.expires_at
    FROM password_reset_tokens r
    JOIN teachers t ON t.id = r.teacher_id
    WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?
    LIMIT 1
  `).bind(await tokenHash(token), Date.now()).first<ResetRow>();
}

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const reset = await validReset(token);
  if (!reset) return error("Ссылка недействительна, использована или истекла", 410);
  return json({ reset: { name: reset.name, email: reset.email, expiresAt: reset.expires_at } });
}

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params;
  const body = await readJson<Body>(request);
  const value = typeof body?.password === "string" ? body.password : "";
  if (value.length < 8) return error("Пароль должен содержать не менее 8 символов");
  const reset = await validReset(token);
  if (!reset) return error("Ссылка недействительна, использована или истекла", 410);

  const password = await makePassword(value);
  const now = Date.now();
  const d1 = getD1();
  const results = await d1.batch([
    d1.prepare(`
      UPDATE teachers SET password_hash = ?, password_salt = ?
      WHERE id = (
        SELECT teacher_id FROM password_reset_tokens
        WHERE id = ? AND used_at IS NULL AND expires_at > ?
      )
    `).bind(password.hash, password.salt, reset.id, now),
    d1.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?")
      .bind(now, reset.id, now),
    d1.prepare("DELETE FROM sessions WHERE teacher_id = ?").bind(reset.teacher_id),
  ]);
  if (Number(results[0].meta.changes ?? 0) !== 1) return error("Ссылка уже использована", 410);
  const cookie = await createSession(request, reset.teacher_id);
  return json({ changed: true }, 200, { "Set-Cookie": cookie });
}
