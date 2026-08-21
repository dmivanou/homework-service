import { getD1 } from "@/db";
import { error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, getTeacher, makePassword, verifyPassword } from "@/lib/auth";

type Body = { currentPassword?: string; newPassword?: string };
type CredentialsRow = { password_hash: string; password_salt: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const body = await readJson<Body>(request);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (newPassword.length < 8) return error("Новый пароль должен содержать не менее 8 символов");
  if (currentPassword === newPassword) return error("Новый пароль должен отличаться от текущего");

  const d1 = getD1();
  const credentials = await d1.prepare("SELECT password_hash, password_salt FROM teachers WHERE id = ? LIMIT 1")
    .bind(teacher.id).first<CredentialsRow>();
  if (!credentials || !(await verifyPassword(currentPassword, credentials.password_salt, credentials.password_hash))) {
    return error("Текущий пароль указан неверно", 401);
  }

  const password = await makePassword(newPassword);
  await d1.batch([
    d1.prepare("UPDATE teachers SET password_hash = ?, password_salt = ? WHERE id = ?")
      .bind(password.hash, password.salt, teacher.id),
    d1.prepare("DELETE FROM sessions WHERE teacher_id = ?").bind(teacher.id),
  ]);
  const cookie = await createSession(request, teacher.id);
  return json({ changed: true }, 200, { "Set-Cookie": cookie });
}
