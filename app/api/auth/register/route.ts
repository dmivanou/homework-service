import { count, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { teachers } from "@/db/schema";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { createSession, makePassword } from "@/lib/auth";

type Body = { name?: string; email?: string; password?: string };

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const body = await readJson<Body>(request);
  const name = cleanText(body?.name, 80);
  const email = cleanText(body?.email, 160).toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  if (name.length < 2) return error("Укажите имя преподавателя");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error("Укажите корректный email");
  if (password.length < 8) return error("Пароль должен содержать не менее 8 символов");

  const db = getDb();
  const [{ total }] = await db.select({ total: count() }).from(teachers);
  if (total > 0) return error("Владелец уже зарегистрирован. Войдите в аккаунт.", 409);
  const exists = await db.select({ id: teachers.id }).from(teachers).where(eq(teachers.email, email)).limit(1);
  if (exists.length) return error("Этот email уже зарегистрирован", 409);

  const id = crypto.randomUUID();
  const passwordData = await makePassword(password);
  await db.insert(teachers).values({ id, email, name, passwordHash: passwordData.hash, passwordSalt: passwordData.salt, createdAt: Date.now() });
  const cookie = await createSession(request, id);
  return json({ user: { id, email, name } }, 201, { "Set-Cookie": cookie });
}
