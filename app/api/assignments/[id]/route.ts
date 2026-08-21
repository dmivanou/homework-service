import { getD1, getMaterialsStore } from "@/db";
import { error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };
type StatusBody = { status?: "active" | "closed"; maxAttempts?: number | null };
type AssignmentRow = { id: string; status: string; due_at: number | null; max_attempts: number | null };
type AssignmentDetailRow = {
  id: string;
  public_token: string;
  title: string;
  subject: string;
  group_name: string;
  instructions_text: string;
  due_at: number | null;
  max_attempts: number | null;
  status: string;
  created_at: number;
  owner_name: string;
  owner_email: string;
};
type MaterialRow = { id: string; object_key: string; filename: string; content_type: string; size: number };
type QuestionRow = {
  id: string;
  sort_order: number;
  type: "test" | "text";
  prompt: string;
  correct_answer: string;
  options_json: string;
  accepted_answers_json: string;
  points: number;
};

function stringList(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function accessibleAssignment(request: Request, id: string) {
  const teacher = await getTeacher(request);
  if (!teacher) return { teacher: null, assignment: null };
  const assignment = await getD1()
    .prepare("SELECT id, status, due_at, max_attempts FROM assignments WHERE id = ? LIMIT 1")
    .bind(id)
    .first<AssignmentRow>();
  return { teacher, assignment };
}

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);

  const d1 = getD1();
  const assignment = await d1.prepare(`
    SELECT a.id, a.public_token, a.title, a.subject, a.group_name, a.instructions_text,
      a.due_at, a.max_attempts, a.status, a.created_at, t.name AS owner_name, t.email AS owner_email
    FROM assignments a
    JOIN teachers t ON t.id = a.teacher_id
    WHERE a.id = ?
    LIMIT 1
  `).bind(id).first<AssignmentDetailRow>();
  if (!assignment) return error("Задание не найдено", 404);

  const questions = await d1.prepare(`
    SELECT id, sort_order, type, prompt, correct_answer, options_json, accepted_answers_json, points
    FROM questions
    WHERE assignment_id = ?
    ORDER BY sort_order
  `).bind(id).all<QuestionRow>();
  const materials = await d1.prepare(`
    SELECT id, object_key, filename, content_type, size
    FROM assignment_materials
    WHERE assignment_id = ?
    ORDER BY sort_order
  `).bind(id).all<MaterialRow>();

  return json({
    assignment: {
      id: assignment.id,
      publicToken: assignment.public_token,
      title: assignment.title,
      subject: assignment.subject,
      groupName: assignment.group_name,
      instructionsText: assignment.instructions_text,
      dueAt: assignment.due_at,
      maxAttempts: assignment.max_attempts,
      status: assignment.status,
      createdAt: assignment.created_at,
      ownerName: assignment.owner_name,
      ownerEmail: assignment.owner_email,
      materials: materials.results.map(material => ({
        id: material.id,
        filename: material.filename,
        contentType: material.content_type,
        size: Number(material.size),
        kind: material.content_type === "application/pdf" ? "pdf" : "image",
        url: `/api/assignments/${encodeURIComponent(id)}/materials/${encodeURIComponent(material.id)}`,
      })),
      questions: questions.results.map(question => ({
        id: question.id,
        sortOrder: question.sort_order,
        type: question.type,
        prompt: question.prompt,
        correctAnswer: question.correct_answer,
        options: stringList(question.options_json),
        acceptedAnswers: stringList(question.accepted_answers_json),
        points: question.points,
      })),
    },
  });
}

export async function PATCH(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { id } = await context.params;
  const { teacher, assignment } = await accessibleAssignment(request, id);
  if (!teacher) return error("Требуется вход", 401);
  if (!assignment) return error("Задание не найдено", 404);

  const body = await readJson<StatusBody>(request);
  const hasStatus = body?.status === "active" || body?.status === "closed";
  const hasAttempts = body && Object.prototype.hasOwnProperty.call(body, "maxAttempts");
  if (!hasStatus && !hasAttempts) return error("Укажите статус или количество попыток");
  if (body?.status !== undefined && !hasStatus) return error("Допустимый статус: active или closed");
  const maxAttempts = body?.maxAttempts === null ? null : Number(body?.maxAttempts);
  if (hasAttempts && maxAttempts !== null && (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10)) return error("Количество попыток должно быть от 1 до 10 или без ограничений");
  if (body?.status === "active" && assignment.due_at !== null && assignment.due_at <= Date.now()) {
    return error("Нельзя открыть задание с истёкшим сроком");
  }
  const nextStatus = hasStatus ? body!.status! : assignment.status;
  const nextMaxAttempts = hasAttempts ? maxAttempts : assignment.max_attempts;
  await getD1().prepare("UPDATE assignments SET status = ?, max_attempts = ? WHERE id = ?").bind(nextStatus, nextMaxAttempts, id).run();
  return json({ assignment: { id, status: nextStatus, maxAttempts: nextMaxAttempts } });
}

export async function DELETE(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { id } = await context.params;
  const { teacher, assignment } = await accessibleAssignment(request, id);
  if (!teacher) return error("Требуется вход", 401);
  if (!assignment) return error("Задание не найдено", 404);

  const d1 = getD1();
  const materialRows = await d1.prepare("SELECT object_key FROM assignment_materials WHERE assignment_id = ?").bind(id).all<{ object_key: string }>();
  if (materialRows.results.length) await Promise.all(materialRows.results.map(row => getMaterialsStore().delete(row.object_key)));
  await d1.batch([
    d1.prepare("DELETE FROM answers WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id = ?)").bind(id),
    d1.prepare("DELETE FROM submissions WHERE assignment_id = ?").bind(id),
    d1.prepare("DELETE FROM questions WHERE assignment_id = ?").bind(id),
    d1.prepare("DELETE FROM assignment_materials WHERE assignment_id = ?").bind(id),
    d1.prepare("DELETE FROM assignments WHERE id = ?").bind(id),
  ]);

  return json({ deleted: true, id });
}
