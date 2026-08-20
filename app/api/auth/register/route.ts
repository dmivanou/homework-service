import { count, eq } from "drizzle-orm";
import { getD1, getDb } from "@/db";
import { teachers } from "@/db/schema";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, makePassword } from "@/lib/auth";
import { tokenHash } from "@/lib/ids";

type Body = { name?: string; email?: string; password?: string; inviteToken?: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const body = await readJson<Body>(request);
  const name = cleanText(body?.name, 80);
  const email = cleanText(body?.email, 160).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  const inviteToken = cleanText(body?.inviteToken, 200);
  if (name.length < 2) return error("Укажите имя преподавателя");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error("Укажите корректный email");
  if (password.length < 8) return error("Пароль должен содержать не менее 8 символов");

  const db = getDb();
  const [{ total }] = await db.select({ total: count() }).from(teachers);
  if (total > 0 && !inviteToken) return error("Регистрация преподавателей доступна только по приглашению.", 403);
  const exists = await db.select({ id: teachers.id }).from(teachers).where(eq(teachers.email, email)).limit(1);
  if (exists.length) return error("Этот email уже зарегистрирован", 409);

  const id = crypto.randomUUID();
  const passwordData = await makePassword(password);
  const createdAt = Date.now();
  const role = total === 0 ? "admin" as const : "teacher" as const;
  if (total === 0) {
    await db.insert(teachers).values({ id, email, name, role, passwordHash: passwordData.hash, passwordSalt: passwordData.salt, createdAt });
  } else {
    const inviteHash = await tokenHash(inviteToken);
    const results = await getD1().batch([
      getD1().prepare(`
        INSERT INTO teachers (id, email, name, role, password_hash, password_salt, created_at)
        SELECT ?, ?, ?, 'teacher', ?, ?, ? FROM teacher_invites
        WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
      `).bind(id, email, name, passwordData.hash, passwordData.salt, createdAt, inviteHash, createdAt),
      getD1().prepare("UPDATE teacher_invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
        .bind(createdAt, inviteHash, createdAt),
    ]);
    if (Number(results[0].meta.changes ?? 0) !== 1) return error("Приглашение недействительно или уже использовано", 410);
  }
  const cookie = await createSession(request, id);
  return json({ user: { id, email, name, role } }, 201, { "Set-Cookie": cookie });
}
