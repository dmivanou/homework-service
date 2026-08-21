import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { publicToken, tokenHash } from "@/lib/ids";

const RESET_TTL_MS = 30 * 60 * 1000;
type Body = { email?: string };
type TeacherRow = { id: string; email: string; name: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const admin = await getTeacher(request);
  if (!admin) return error("Требуется вход", 401);
  if (admin.role !== "admin") return error("Только администратор может восстанавливать доступ", 403);
  const body = await readJson<Body>(request);
  const email = cleanText(body?.email, 160).toLowerCase();
  if (!email) return error("Укажите email преподавателя");

  const d1 = getD1();
  const teacher = await d1.prepare("SELECT id, email, name FROM teachers WHERE email = ? LIMIT 1")
    .bind(email).first<TeacherRow>();
  if (!teacher) return error("Преподаватель с таким email не найден", 404);

  const token = publicToken(32);
  const hash = await tokenHash(token);
  const now = Date.now();
  const expiresAt = now + RESET_TTL_MS;
  await d1.batch([
    d1.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE teacher_id = ? AND used_at IS NULL")
      .bind(now, teacher.id),
    d1.prepare("INSERT INTO password_reset_tokens (id, teacher_id, created_by, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)")
      .bind(crypto.randomUUID(), teacher.id, admin.id, hash, expiresAt, now),
  ]);
  return json({ reset: { token, expiresAt, teacher: { name: teacher.name, email: teacher.email } } }, 201);
}
