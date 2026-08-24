import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { DRAFT_TTL_MS, hashResumeToken, newResumeToken, validResumeToken } from "@/lib/drafts";
import { normalizeTestOption } from "@/lib/grading";
import { uniqueOptions } from "@/lib/questions";
import { studentIdentity } from "@/lib/students";

type Context = { params: Promise<{ token: string }> };
type DraftAnswer = { questionId?: string; text?: string };
type Body = {
  studentName?: string;
  studentCode?: string;
  resumeToken?: string;
  answers?: DraftAnswer[];
  currentQuestionIndex?: number;
};
type AssignmentRow = { id: string; status: string; due_at: number | null; max_attempts: number | null };
type DraftRow = {
  id: string;
  student_name: string;
  student_code: string | null;
  student_key: string;
  attempt_id: string;
  answers_json: string;
  current_question_index: number;
  updated_at: number;
};
type QuestionRow = { id: string; type: "test" | "text"; options_json: string };

async function currentAssignment(token: string) {
  return getD1().prepare("SELECT id, status, due_at, max_attempts FROM assignments WHERE public_token = ? LIMIT 1")
    .bind(token)
    .first<AssignmentRow>();
}

async function availableAssignment(token: string) {
  const d1 = getD1();
  const assignment = await currentAssignment(token);
  if (!assignment || assignment.status !== "active") return { response: error("Задание не найдено или уже закрыто", 404) } as const;
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return { response: error("Срок выполнения задания истёк", 410) } as const;
  }
  return { assignment } as const;
}

async function attemptAvailability(assignment: AssignmentRow, studentKey: string) {
  const row = await getD1().prepare("SELECT COUNT(*) AS attempts FROM submissions WHERE assignment_id = ? AND student_key = ?")
    .bind(assignment.id, studentKey)
    .first<{ attempts: number }>();
  const attemptsUsed = Number(row?.attempts ?? 0);
  const attemptsRemaining = assignment.max_attempts === null ? null : Math.max(0, assignment.max_attempts - attemptsUsed);
  return { attemptsUsed, attemptsRemaining, maxAttempts: assignment.max_attempts, nextAttempt: attemptsUsed + 1 };
}

function limitResponse(attemptsUsed: number, maxAttempts: number) {
  return json({ error: "Все попытки уже использованы", code: "ATTEMPT_LIMIT_REACHED", attemptsUsed, maxAttempts }, 409);
}

function draftAnswers(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

async function draftResponse(assignment: AssignmentRow, draft: DraftRow, resumeToken: string) {
  const availability = await attemptAvailability(assignment, draft.student_key);
  if (availability.attemptsRemaining === 0 && assignment.max_attempts !== null) return limitResponse(availability.attemptsUsed, assignment.max_attempts);
  return json({
    ...availability,
    draft: {
      resumeToken,
      attemptId: draft.attempt_id,
      studentName: draft.student_name,
      studentCode: draft.student_code ?? "",
      answers: draftAnswers(draft.answers_json),
      currentQuestionIndex: Number(draft.current_question_index),
      updatedAt: Number(draft.updated_at),
    },
  });
}

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params;
  const body = await readJson<Body>(request);
  const state = await availableAssignment(token);
  if ("response" in state) return state.response;
  const { assignment } = state;
  const d1 = getD1();
  const suppliedResumeToken = cleanText(body?.resumeToken, 100);

  if (suppliedResumeToken) {
    if (!validResumeToken(suppliedResumeToken)) return json({ error: "Сохранённый черновик не найден", code: "DRAFT_NOT_FOUND" }, 404);
    const tokenHash = await hashResumeToken(suppliedResumeToken);
    const draft = await d1.prepare(`
      SELECT id, student_name, student_code, student_key, attempt_id, answers_json, current_question_index, updated_at
      FROM submission_drafts WHERE assignment_id = ? AND resume_token_hash = ? LIMIT 1
    `).bind(assignment.id, tokenHash).first<DraftRow>();
    if (!draft) return json({ error: "Сохранённый черновик не найден", code: "DRAFT_NOT_FOUND" }, 404);
    return draftResponse(assignment, draft, suppliedResumeToken);
  }

  const studentName = cleanText(body?.studentName, 100);
  const studentCode = cleanText(body?.studentCode, 40) || null;
  if (studentName.length < 2) return error("Укажите имя и фамилию");
  if (assignment.max_attempts !== null && !studentCode) return error("Для этого задания нужен код ученика");
  const studentKey = studentIdentity(studentName, studentCode);
  const availability = await attemptAvailability(assignment, studentKey);
  if (availability.attemptsRemaining === 0 && assignment.max_attempts !== null) return limitResponse(availability.attemptsUsed, assignment.max_attempts);

  const now = Date.now();
  await d1.prepare("DELETE FROM submission_drafts WHERE updated_at < ?").bind(now - DRAFT_TTL_MS).run();
  const resumeToken = newResumeToken();
  const resumeTokenHash = await hashResumeToken(resumeToken);
  const existing = await d1.prepare("SELECT id, attempt_id, answers_json, current_question_index, created_at, updated_at FROM submission_drafts WHERE assignment_id = ? AND student_key = ? LIMIT 1")
    .bind(assignment.id, studentKey)
    .first<{ id: string; attempt_id: string; answers_json: string; current_question_index: number; created_at: number; updated_at: number }>();
  const id = existing?.id ?? crypto.randomUUID();
  const attemptId = existing?.attempt_id ?? crypto.randomUUID();
  if (existing) {
    await d1.prepare(`
      UPDATE submission_drafts
      SET student_name = ?, student_code = ?, resume_token_hash = ?, updated_at = ?
      WHERE id = ?
    `).bind(studentName, studentCode, resumeTokenHash, now, id).run();
  } else {
    await d1.prepare(`
      INSERT INTO submission_drafts
        (id, assignment_id, student_name, student_code, student_key, attempt_id, resume_token_hash,
         answers_json, current_question_index, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 0, ?, ?)
    `).bind(id, assignment.id, studentName, studentCode, studentKey, attemptId, resumeTokenHash, now, now).run();
  }
  return draftResponse(assignment, {
    id,
    student_name: studentName,
    student_code: studentCode,
    student_key: studentKey,
    attempt_id: attemptId,
    answers_json: existing?.answers_json ?? "{}",
    current_question_index: Number(existing?.current_question_index ?? 0),
    updated_at: now,
  }, resumeToken);
}

export async function PATCH(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params;
  const body = await readJson<Body>(request);
  const resumeToken = cleanText(body?.resumeToken, 100);
  if (!validResumeToken(resumeToken)) return json({ error: "Сохранённый черновик не найден", code: "DRAFT_NOT_FOUND" }, 404);
  const state = await availableAssignment(token);
  if ("response" in state) return state.response;
  const { assignment } = state;
  const d1 = getD1();
  const tokenHash = await hashResumeToken(resumeToken);
  const draft = await d1.prepare("SELECT id, student_key FROM submission_drafts WHERE assignment_id = ? AND resume_token_hash = ? LIMIT 1")
    .bind(assignment.id, tokenHash)
    .first<{ id: string; student_key: string }>();
  if (!draft) return json({ error: "Сохранённый черновик не найден", code: "DRAFT_NOT_FOUND" }, 404);
  const availability = await attemptAvailability(assignment, draft.student_key);
  if (availability.attemptsRemaining === 0 && assignment.max_attempts !== null) return limitResponse(availability.attemptsUsed, assignment.max_attempts);

  const questions = await d1.prepare("SELECT id, type, options_json FROM questions WHERE assignment_id = ? ORDER BY sort_order")
    .bind(assignment.id)
    .all<QuestionRow>();
  const submitted = Array.isArray(body?.answers) ? body.answers : [];
  if (submitted.length > questions.results.length) return error("Неверный набор черновых ответов");
  const questionById = new Map(questions.results.map(question => [question.id, question]));
  const ids = submitted.map(answer => typeof answer.questionId === "string" ? answer.questionId : "");
  if (new Set(ids).size !== ids.length || ids.some(id => !questionById.has(id))) return error("Неверный набор черновых ответов");
  const savedAnswers: Record<string, string> = {};
  for (const item of submitted) {
    const questionId = typeof item.questionId === "string" ? item.questionId : "";
    const text = cleanText(item.text, 2000);
    if (!text) continue;
    const question = questionById.get(questionId)!;
    if (question.type === "test" && !uniqueOptions(JSON.parse(question.options_json)).some(option => normalizeTestOption(option) === normalizeTestOption(text))) {
      return error("В черновике выбран неизвестный вариант ответа");
    }
    savedAnswers[questionId] = text;
  }
  const requestedIndex = Number.isInteger(body?.currentQuestionIndex) ? Number(body.currentQuestionIndex) : 0;
  const currentQuestionIndex = Math.max(0, Math.min(requestedIndex, Math.max(0, questions.results.length - 1)));
  const now = Date.now();
  const updated = await d1.prepare(`
    UPDATE submission_drafts SET answers_json = ?, current_question_index = ?, updated_at = ?
    WHERE id = ? AND resume_token_hash = ?
  `).bind(JSON.stringify(savedAnswers), currentQuestionIndex, now, draft.id, tokenHash).run();
  if (!updated.meta.changes) return json({ error: "Сохранённый черновик не найден", code: "DRAFT_NOT_FOUND" }, 404);
  return json({ saved: true, updatedAt: now });
}
