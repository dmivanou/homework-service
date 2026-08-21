import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { studentIdentity } from "@/lib/students";

type Context = { params: Promise<{ token: string }> };
type Body = { studentName?: string; studentCode?: string };
type AssignmentRow = { id: string; status: string; due_at: number | null; max_attempts: number | null };

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params;
  const body = await readJson<Body>(request);
  const studentName = cleanText(body?.studentName, 100);
  const studentCode = cleanText(body?.studentCode, 40) || null;
  if (studentName.length < 2) return error("Укажите имя и фамилию");

  const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, status, due_at, max_attempts FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<AssignmentRow>();
  if (!assignment || assignment.status !== "active") return error("Задание не найдено или уже закрыто", 404);
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  if (assignment.max_attempts !== null && !studentCode) return error("Для этого задания нужен код ученика");

  const studentKey = studentIdentity(studentName, studentCode);
  const countRow = await d1.prepare("SELECT COUNT(*) AS attempts FROM submissions WHERE assignment_id = ? AND student_key = ?").bind(assignment.id, studentKey).first<{ attempts: number }>();
  const attemptsUsed = Number(countRow?.attempts ?? 0);
  const attemptsRemaining = assignment.max_attempts === null ? null : Math.max(0, assignment.max_attempts - attemptsUsed);
  if (attemptsRemaining === 0) return json({ error: "Все попытки уже использованы", code: "ATTEMPT_LIMIT_REACHED", attemptsUsed, maxAttempts: assignment.max_attempts }, 409);

  return json({ attemptsUsed, attemptsRemaining, maxAttempts: assignment.max_attempts, nextAttempt: attemptsUsed + 1 });
}
