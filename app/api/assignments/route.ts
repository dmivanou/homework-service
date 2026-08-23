import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { normalizeTestOption } from "@/lib/grading";
import { publicToken } from "@/lib/ids";
import { uniqueOptions } from "@/lib/questions";

type QuestionInput = { type?: "test" | "text"; prompt?: string; correctAnswer?: string; options?: string[]; acceptedAnswers?: string[]; points?: number };
type Body = { title?: string; subject?: string; groupName?: string; instructionsText?: string; dueAt?: string | number | null; maxAttempts?: number | null; questions?: QuestionInput[] };
type AssignmentRow = { id: string; public_token: string; title: string; subject: string; group_name: string; due_at: number | null; max_attempts: number | null; status: string; created_at: number; submitted: number; question_count: number; owner_name: string; owner_email: string };

const MAX_ASSIGNMENT_QUESTIONS = 1000;
const MAX_QUESTION_OPTIONS = 32;

function mapAssignment(row: AssignmentRow) {
  return { id: row.id, publicToken: row.public_token, title: row.title, subject: row.subject, groupName: row.group_name, dueAt: row.due_at, maxAttempts: row.max_attempts, status: row.status, createdAt: row.created_at, submitted: Number(row.submitted), questionCount: Number(row.question_count), ownerName: row.owner_name, ownerEmail: row.owner_email };
}

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const d1 = getD1();
  await d1.prepare("UPDATE assignments SET status = 'closed' WHERE status = 'active' AND due_at IS NOT NULL AND due_at <= ?")
    .bind(Date.now()).run();
  const result = await d1.prepare(`
    SELECT a.id, a.public_token, a.title, a.subject, a.group_name, a.due_at, a.max_attempts, a.status, a.created_at,
      t.name AS owner_name, t.email AS owner_email,
      COUNT(DISTINCT s.id) AS submitted,
      COUNT(DISTINCT q.id) AS question_count
    FROM assignments a
    JOIN teachers t ON t.id = a.teacher_id
    LEFT JOIN questions q ON q.assignment_id = a.id
    LEFT JOIN submissions s ON s.assignment_id = a.id
    GROUP BY a.id
    ORDER BY a.created_at DESC
  `).all<AssignmentRow>();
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
  const instructionsText = cleanText(body?.instructionsText, 10000);
  const questionInputs = Array.isArray(body?.questions) ? body.questions : [];
  if (!title || !subject || !groupName) return error("Заполните название, предмет и класс");
  if (!questionInputs.length) return error("Добавьте хотя бы один вопрос");
  if (questionInputs.length > MAX_ASSIGNMENT_QUESTIONS) return error(`В одном задании можно опубликовать до ${MAX_ASSIGNMENT_QUESTIONS} вопросов`);
  if (questionInputs.some(question => Array.isArray(question?.options) && question.options.length > MAX_QUESTION_OPTIONS)) return error(`В одном вопросе можно указать до ${MAX_QUESTION_OPTIONS} вариантов ответа`);

  let duplicateOptions = false;
  let invalidPoints = false;
  const cleaned = questionInputs.map((question, index) => {
    const rawOptions = Array.isArray(question.options) ? question.options.map(x => cleanText(x, 300)).filter(Boolean) : [];
    const options = uniqueOptions(rawOptions);
    if (options.length !== rawOptions.length) duplicateOptions = true;
    const requestedPoints = question.points === undefined ? 1 : Number(question.points);
    if (requestedPoints !== 1 && requestedPoints !== 2) invalidPoints = true;
    return {
    id: crypto.randomUUID(), sortOrder: index, type: question.type === "text" ? "text" as const : "test" as const,
    prompt: cleanText(question.prompt, 1000), correctAnswer: cleanText(question.correctAnswer, 500),
    options,
    acceptedAnswers: Array.isArray(question.acceptedAnswers) ? question.acceptedAnswers.map(x => cleanText(x, 500)).filter(Boolean).slice(0, 20) : [],
    points: requestedPoints === 2 ? 2 : 1,
  }; });
  if (duplicateOptions) return error("Варианты ответа не должны повторяться");
  if (invalidPoints) return error("За вопрос можно назначить только 1 или 2 балла");
  if (cleaned.some(question => !question.prompt || !question.correctAnswer || (question.type === "test" && question.options.length < 2))) return error("Проверьте вопросы и правильные ответы");
  if (cleaned.some(question => question.type === "test" && !question.options.some(option => normalizeTestOption(option) === normalizeTestOption(question.correctAnswer)))) return error("Правильный ответ теста должен совпадать с одним из вариантов");

  let dueAt: number | null = null;
  if (body?.dueAt) { const parsed = typeof body.dueAt === "number" ? body.dueAt : Date.parse(body.dueAt); if (Number.isFinite(parsed)) dueAt = parsed; }
  const maxAttempts = body?.maxAttempts === null || body?.maxAttempts === undefined ? null : Number(body.maxAttempts);
  if (maxAttempts !== null && (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10)) return error("Количество попыток должно быть от 1 до 10 или без ограничений");
  const id = crypto.randomUUID(); const token = publicToken(); const createdAt = Date.now(); const d1 = getD1();
  if (dueAt !== null && dueAt <= createdAt) return error("Срок выполнения должен быть в будущем");
  const questionRows = cleaned.map(question => ({
    id: question.id,
    sortOrder: question.sortOrder,
    type: question.type,
    prompt: question.prompt,
    correctAnswer: question.correctAnswer,
    optionsJson: JSON.stringify(question.options),
    acceptedAnswersJson: JSON.stringify(question.acceptedAnswers),
    points: question.points,
  }));
  const questionChunks = Array.from({ length: Math.ceil(questionRows.length / 40) }, (_, index) => questionRows.slice(index * 40, (index + 1) * 40));
  const insertQuestions = d1.prepare(`
    INSERT INTO questions (id, assignment_id, sort_order, type, prompt, correct_answer, options_json, accepted_answers_json, points)
    SELECT
      json_extract(value, '$.id'),
      ?,
      CAST(json_extract(value, '$.sortOrder') AS INTEGER),
      json_extract(value, '$.type'),
      json_extract(value, '$.prompt'),
      json_extract(value, '$.correctAnswer'),
      json_extract(value, '$.optionsJson'),
      json_extract(value, '$.acceptedAnswersJson'),
      CAST(json_extract(value, '$.points') AS INTEGER)
    FROM json_each(?)
  `);
  await d1.batch([
    d1.prepare("INSERT INTO assignments (id, teacher_id, public_token, title, subject, group_name, instructions_text, due_at, max_attempts, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)").bind(id, teacher.id, token, title, subject, groupName, instructionsText, dueAt, maxAttempts, createdAt),
    ...questionChunks.map(rows => insertQuestions.bind(id, JSON.stringify(rows))),
  ]);
  return json({ assignment: { id, publicToken: token, title, subject, groupName, dueAt, maxAttempts, status: "active", createdAt, submitted: 0, questionCount: cleaned.length, ownerName: teacher.name, ownerEmail: teacher.email } }, 201);
}
