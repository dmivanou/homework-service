import { getD1 } from "@/db";
import { error, json } from "@/lib/api";

type Context = { params: Promise<{ token: string }> };
type AssignmentRow = { id: string; title: string; subject: string; group_name: string; due_at: number | null; status: string };
type QuestionRow = { id: string; sort_order: number; type: "test" | "text"; prompt: string; options_json: string; points: number };

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params; const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, title, subject, group_name, due_at, status FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<AssignmentRow>();
  if (!assignment || assignment.status !== "active") return error("Задание не найдено или уже закрыто", 404);
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  const questions = await d1.prepare("SELECT id, sort_order, type, prompt, options_json, points FROM questions WHERE assignment_id = ? ORDER BY sort_order").bind(assignment.id).all<QuestionRow>();
  return json({ assignment: { id: assignment.id, title: assignment.title, subject: assignment.subject, groupName: assignment.group_name, dueAt: assignment.due_at, questions: questions.results.map(question => ({ id: question.id, type: question.type, prompt: question.prompt, options: JSON.parse(question.options_json), points: question.points })) } });
}
