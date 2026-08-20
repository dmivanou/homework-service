import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { teachers } from "@/db/schema";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, verifyPassword } from "@/lib/auth";

type Body = { email?: string; password?: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const body = await readJson<Body>(request);
  const email = cleanText(body?.email, 160).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  const rows = await getDb().select().from(teachers).where(eq(teachers.email, email)).limit(1);
  const teacher = rows[0];
  if (!teacher || !(await verifyPassword(password, teacher.passwordSalt, teacher.passwordHash))) return error("Неверный email или пароль", 401);
  const cookie = await createSession(request, teacher.id);
  return json({ user: { id: teacher.id, email: teacher.email, name: teacher.name } }, 200, { "Set-Cookie": cookie });
}
