import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { uniqueOptions } from "@/lib/questions";

type Context = { params: Promise<{ token: string }> };
type AssignmentRow = { id: string; title: string; subject: string; group_name: string; instructions_text: string; due_at: number | null; max_attempts: number | null; status: string };
type QuestionRow = { id: string; sort_order: number; type: "test" | "text"; prompt: string; options_json: string; points: number };
type MaterialRow = { id: string; filename: string; content_type: string; size: number };

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params; const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, title, subject, group_name, instructions_text, due_at, max_attempts, status FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<AssignmentRow>();
  if (!assignment || assignment.status !== "active") return error("Задание не найдено или уже закрыто", 404);
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  const questions = await d1.prepare("SELECT id, sort_order, type, prompt, options_json, points FROM questions WHERE assignment_id = ? ORDER BY sort_order").bind(assignment.id).all<QuestionRow>();
  const materials = await d1.prepare("SELECT id, filename, content_type, size FROM assignment_materials WHERE assignment_id = ? ORDER BY sort_order").bind(assignment.id).all<MaterialRow>();
  return json({ assignment: { id: assignment.id, title: assignment.title, subject: assignment.subject, groupName: assignment.group_name, instructionsText: assignment.instructions_text, dueAt: assignment.due_at, maxAttempts: assignment.max_attempts, materials: materials.results.map(material => ({ id: material.id, filename: material.filename, contentType: material.content_type, size: Number(material.size), kind: material.content_type === "application/pdf" ? "pdf" : "image", url: `/api/public/assignments/${encodeURIComponent(token)}/materials/${encodeURIComponent(material.id)}` })), questions: questions.results.map(question => ({ id: question.id, type: question.type, prompt: question.prompt, options: uniqueOptions(JSON.parse(question.options_json)), points: question.points })) } });
}
