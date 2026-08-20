import { getDb } from "@/db";
import { teacherInvites } from "@/db/schema";
import { error, json, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { publicToken, tokenHash } from "@/lib/ids";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  if (teacher.role !== "admin") return error("Только администратор может приглашать преподавателей", 403);

  const token = publicToken(24);
  const now = Date.now();
  await getDb().insert(teacherInvites).values({
    id: crypto.randomUUID(),
    invitedBy: teacher.id,
    tokenHash: await tokenHash(token),
    expiresAt: now + INVITE_TTL_MS,
    createdAt: now,
  });
  return json({ invite: { token, expiresAt: now + INVITE_TTL_MS } }, 201);
}
