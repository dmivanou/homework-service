import { getD1 } from "@/db";
import { error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };
type Body = { decision?: "correct" | "incorrect" };
type AnswerRow = { submission_id: string; points: number };
type TotalsRow = { score: number; remaining: number };

export async function PATCH(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const body = await readJson<Body>(request); if (body?.decision !== "correct" && body?.decision !== "incorrect") return error("Укажите решение");
  const { id } = await context.params; const d1 = getD1();
  const answer = await d1.prepare(`SELECT ans.submission_id, q.points FROM answers ans JOIN questions q ON q.id = ans.question_id JOIN submissions s ON s.id = ans.submission_id JOIN assignments a ON a.id = s.assignment_id WHERE ans.id = ? AND a.teacher_id = ? AND ans.status = 'review' LIMIT 1`).bind(id, teacher.id).first<AnswerRow>();
  if (!answer) return error("Ответ не найден", 404);
  await d1.prepare("UPDATE answers SET status = ?, score = ?, confidence = 100, feedback = ?, reviewed_at = ? WHERE id = ?").bind(body.decision, body.decision === "correct" ? answer.points : 0, body.decision === "correct" ? "Засчитано преподавателем." : "Не засчитано преподавателем.", Date.now(), id).run();
  const totals = await d1.prepare("SELECT COALESCE(SUM(score), 0) AS score, SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS remaining FROM answers WHERE submission_id = ?").bind(answer.submission_id).first<TotalsRow>();
  await d1.prepare("UPDATE submissions SET score = ?, status = ? WHERE id = ?").bind(Number(totals?.score ?? 0), Number(totals?.remaining ?? 0) > 0 ? "review" : "graded", answer.submission_id).run();
  return json({ ok: true });
}
