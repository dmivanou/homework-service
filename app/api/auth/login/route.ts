import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { teachers } from "@/db/schema";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, verifyPassword } from "@/lib/auth";
import { checkLoginLimit, clearLoginFailures, recordLoginFailure } from "@/lib/rate-limit";

type Body = { email?: string; password?: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const body = await readJson<Body>(request);
  const email = cleanText(body?.email, 160).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  const limit = await checkLoginLimit(request, email);
  if (!limit.allowed) {
    return json({ error: "Слишком много попыток. Попробуйте через 15 минут." }, 429, { "Retry-After": String(limit.retryAfter) });
  }
  const rows = await getDb().select().from(teachers).where(eq(teachers.email, email)).limit(1);
  const teacher = rows[0];
  if (!teacher || !(await verifyPassword(password, teacher.passwordSalt, teacher.passwordHash))) {
    await recordLoginFailure(limit.key);
    return error("Неверный email или пароль", 401);
  }
  await clearLoginFailures(limit.key);
  const cookie = await createSession(request, teacher.id);
  return json({ user: { id: teacher.id, email: teacher.email, name: teacher.name, role: teacher.role } }, 200, { "Set-Cookie": cookie });
}
