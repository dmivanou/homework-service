import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { normalizeAnswer } from "@/lib/grading";
import { publicToken } from "@/lib/ids";

type QuestionInput = { type?: "test" | "text"; prompt?: string; correctAnswer?: string; options?: string[]; acceptedAnswers?: string[]; points?: number };
type Body = { title?: string; subject?: string; groupName?: string; dueAt?: string | number | null; questions?: QuestionInput[] };
type AssignmentRow = { id: string; public_token: string; title: string; subject: string; group_name: string; due_at: number | null; status: string; created_at: number; submitted: number; review: number; question_count: number };

function mapAssignment(row: AssignmentRow) {
  return { id: row.id, publicToken: row.public_token, title: row.title, subject: row.subject, groupName: row.group_name, dueAt: row.due_at, status: row.status, createdAt: row.created_at, submitted: Number(row.submitted), review: Number(row.review), questionCount: Number(row.question_count) };
}

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const result = await getD1().prepare(`
    SELECT a.id, a.public_token, a.title, a.subject, a.group_name, a.due_at, a.status, a.created_at,
      COUNT(DISTINCT s.id) AS submitted,
      COUNT(DISTINCT CASE WHEN ans.status = 'review' THEN ans.id END) AS review,
      COUNT(DISTINCT q.id) AS question_count
    FROM assignments a
    LEFT JOIN questions q ON q.assignment_id = a.id
    LEFT JOIN submissions s ON s.assignment_id = a.id
    LEFT JOIN answers ans ON ans.submission_id = s.id
    WHERE a.teacher_id = ?
    GROUP BY a.id
    ORDER BY a.created_at DESC
  `).bind(teacher.id).all<AssignmentRow>();
  return json({ assignments: result.results.map(mapAssignment) });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const body = await readJson<Body>(request);
  const title = cleanText(body?.title, 140);
  const subject = cleanText(body?.subject, 80);
  const groupName = cleanText(body?.groupName, 80);
  const questionInputs = Array.isArray(body?.questions) ? body.questions.slice(0, 50) : [];
  if (!title || !subject || !groupName) return error("Заполните название, предмет и класс");
  if (!questionInputs.length) return error("Добавьте хотя бы один вопрос");

  const cleaned = questionInputs.map((question, index) => ({
    id: crypto.randomUUID(), sortOrder: index, type: question.type === "text" ? "text" as const : "test" as const,
    prompt: cleanText(question.prompt, 1000), correctAnswer: cleanText(question.correctAnswer, 500),
    options: Array.isArray(question.options) ? question.options.map(x => cleanText(x, 300)).filter(Boolean).slice(0, 8) : [],
    acceptedAnswers: Array.isArray(question.acceptedAnswers) ? question.acceptedAnswers.map(x => cleanText(x, 500)).filter(Boolean).slice(0, 20) : [],
    points: Math.min(100, Math.max(1, Number(question.points) || 1)),
  }));
  if (cleaned.some(question => !question.prompt || !question.correctAnswer || (question.type === "test" && question.options.length < 2))) return error("Проверьте вопросы и правильные ответы");
  if (cleaned.some(question => question.type === "test" && !question.options.some(option => normalizeAnswer(option) === normalizeAnswer(question.correctAnswer)))) return error("Правильный ответ теста должен совпадать с одним из вариантов");

  let dueAt: number | null = null;
  if (body?.dueAt) { const parsed = typeof body.dueAt === "number" ? body.dueAt : Date.parse(body.dueAt); if (Number.isFinite(parsed)) dueAt = parsed; }
  const id = crypto.randomUUID(); const token = publicToken(); const createdAt = Date.now(); const d1 = getD1();
  await d1.batch([
    d1.prepare("INSERT INTO assignments (id, teacher_id, public_token, title, subject, group_name, due_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)").bind(id, teacher.id, token, title, subject, groupName, dueAt, createdAt),
    ...cleaned.map(question => d1.prepare("INSERT INTO questions (id, assignment_id, sort_order, type, prompt, correct_answer, options_json, accepted_answers_json, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(question.id, id, question.sortOrder, question.type, question.prompt, question.correctAnswer, JSON.stringify(question.options), JSON.stringify(question.acceptedAnswers), question.points)),
  ]);
  return json({ assignment: { id, publicToken: token, title, subject, groupName, dueAt, status: "active", createdAt, submitted: 0, review: 0, questionCount: cleaned.length } }, 201);
}
