import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { hashResumeToken, validResumeToken } from "@/lib/drafts";
import { gradeSubmittedAnswer, normalizeTestOption } from "@/lib/grading";
import { uniqueOptions } from "@/lib/questions";
import { studentIdentity } from "@/lib/students";

type Context = { params: Promise<{ token: string }> };
type Body = { studentName?: string; studentCode?: string; attemptId?: string; resumeToken?: string; allowIncomplete?: boolean; answers?: Array<{ questionId?: string; text?: string }> };
type AssignmentRow = { id: string; status: string; due_at: number | null; max_attempts: number | null };
type QuestionRow = { id: string; type: "test" | "text"; correct_answer: string; options_json: string; accepted_answers_json: string; points: number };
type ExistingSubmission = { id: string; student_key: string | null; score: number; max_score: number; status: "graded" | "review"; attempt_number: number };
type ExistingAnswer = { question_id: string; status: "correct" | "incorrect" | "review"; score: number; confidence: number; feedback: string };

function validAttemptId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

async function attemptCount(d1: ReturnType<typeof getD1>, assignmentId: string, studentKey: string) {
  const row = await d1.prepare("SELECT COUNT(*) AS attempts FROM submissions WHERE assignment_id = ? AND student_key = ?").bind(assignmentId, studentKey).first<{ attempts: number }>();
  return Number(row?.attempts ?? 0);
}

async function currentAssignment(d1: ReturnType<typeof getD1>, assignmentId: string) {
  return d1.prepare("SELECT id, status, due_at, max_attempts FROM assignments WHERE id = ? LIMIT 1")
    .bind(assignmentId)
    .first<AssignmentRow>();
}

async function existingSubmission(d1: ReturnType<typeof getD1>, assignmentId: string, idempotencyKey: string) {
  return d1.prepare(`
    SELECT id, student_key, score, max_score, status, attempt_number
    FROM submissions
    WHERE assignment_id = ? AND idempotency_key = ?
    LIMIT 1
  `).bind(assignmentId, idempotencyKey).first<ExistingSubmission>();
}

async function existingResponse(d1: ReturnType<typeof getD1>, submission: ExistingSubmission, maxAttempts: number | null, status = 200) {
  const answers = await d1.prepare("SELECT question_id, status, score, confidence, feedback FROM answers WHERE submission_id = ? ORDER BY rowid").bind(submission.id).all<ExistingAnswer>();
  return json({ submission: {
    id: submission.id,
    score: Number(submission.score),
    maxScore: Number(submission.max_score),
    status: submission.status,
    attemptNumber: Number(submission.attempt_number),
    maxAttempts,
    attemptsRemaining: maxAttempts === null ? null : Math.max(0, maxAttempts - Number(submission.attempt_number)),
    answers: answers.results.map(item => ({ questionId: item.question_id, status: item.status, score: Number(item.score), confidence: Number(item.confidence), feedback: item.feedback })),
  } }, status);
}

function limitResponse(attemptsUsed: number, maxAttempts: number) {
  return json({ error: "Все попытки уже использованы", code: "ATTEMPT_LIMIT_REACHED", attemptsUsed, maxAttempts }, 409);
}

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params;
  const body = await readJson<Body>(request);
  const studentName = cleanText(body?.studentName, 100);
  const studentCode = cleanText(body?.studentCode, 40) || null;
  const submittedAttemptId = cleanText(body?.attemptId, 80);
  if (studentName.length < 2) return error("Укажите имя и фамилию");
  if (submittedAttemptId && !validAttemptId(submittedAttemptId)) return error("Некорректный идентификатор попытки");

  const submittedAnswers = Array.isArray(body?.answers) ? body.answers : [];
  const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, status, due_at, max_attempts FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<AssignmentRow>();
  if (!assignment) return error("Задание не найдено или уже закрыто", 404);

  const studentKey = studentIdentity(studentName, studentCode);
  const idempotencyKey = submittedAttemptId || crypto.randomUUID();
  const priorSubmission = submittedAttemptId ? await existingSubmission(d1, assignment.id, idempotencyKey) : null;
  if (priorSubmission) {
    if (priorSubmission.student_key !== studentKey) return error("Эта попытка принадлежит другому ученику", 409);
    await d1.prepare("DELETE FROM submission_drafts WHERE assignment_id = ? AND student_key = ?").bind(assignment.id, studentKey).run();
    return existingResponse(d1, priorSubmission, assignment.max_attempts);
  }
  const resumeToken = cleanText(body?.resumeToken, 100);
  if (resumeToken) {
    if (!validResumeToken(resumeToken)) return error("Сохранённый черновик не найден", 409);
    const resumeTokenHash = await hashResumeToken(resumeToken);
    const draft = await d1.prepare("SELECT student_key, attempt_id FROM submission_drafts WHERE assignment_id = ? AND resume_token_hash = ? LIMIT 1")
      .bind(assignment.id, resumeTokenHash)
      .first<{ student_key: string; attempt_id: string }>();
    if (!draft || draft.student_key !== studentKey || (submittedAttemptId && draft.attempt_id !== submittedAttemptId)) return error("Этот черновик принадлежит другой попытке", 409);
  }
  if (assignment.status !== "active") return error("Задание не найдено или уже закрыто", 404);
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  if (assignment.max_attempts !== null && !studentCode) return error("Для этого задания нужен код ученика");

  const questions = await d1.prepare("SELECT id, type, correct_answer, options_json, accepted_answers_json, points FROM questions WHERE assignment_id = ? ORDER BY sort_order").bind(assignment.id).all<QuestionRow>();
  if (!questions.results.length) return error("В задании нет вопросов", 409);
  const questionIds = new Set(questions.results.map(question => question.id));
  const submittedIds = submittedAnswers.map(answer => typeof answer.questionId === "string" ? answer.questionId : "");
  const allowIncomplete = body?.allowIncomplete === true;
  if (submittedAnswers.length > questions.results.length || new Set(submittedIds).size !== submittedIds.length || submittedIds.some(id => !questionIds.has(id))) return error("Неверный набор ответов");
  const answerMap = new Map(submittedAnswers.map(answer => [answer.questionId, cleanText(answer.text, 2000)]));
  const answeredCount = questions.results.filter(question => Boolean(answerMap.get(question.id))).length;
  if (!answeredCount) return error("Ответьте хотя бы на один вопрос");
  if (!allowIncomplete && (submittedAnswers.length !== questions.results.length || answeredCount !== questions.results.length)) return error("Ответьте на все вопросы");
  if (questions.results.some(question => question.type === "test" && answerMap.get(question.id) && !uniqueOptions(JSON.parse(question.options_json)).some(option => normalizeTestOption(option) === normalizeTestOption(answerMap.get(question.id) ?? "")))) return error("Выбран неизвестный вариант ответа");

  const graded = questions.results.map(question => {
    const text = answerMap.get(question.id) ?? "";
    const result = gradeSubmittedAnswer({ type: question.type, answer: text, correctAnswer: question.correct_answer, acceptedAnswers: JSON.parse(question.accepted_answers_json), points: question.points });
    return { id: crypto.randomUUID(), questionId: question.id, text, ...result, points: question.points };
  });
  const submissionId = crypto.randomUUID();
  const score = graded.reduce((sum, item) => sum + item.score, 0);
  const maxScore = graded.reduce((sum, item) => sum + item.points, 0);
  const answerRows = graded.map(item => ({ id: item.id, questionId: item.questionId, text: item.text, score: item.score, confidence: item.confidence, status: item.status, feedback: item.feedback }));
  const answerChunks = Array.from({ length: Math.ceil(answerRows.length / 40) }, (_, index) => answerRows.slice(index * 40, (index + 1) * 40));
  const insertAnswers = d1.prepare(`
    INSERT INTO answers (id, submission_id, question_id, answer_text, score, confidence, status, feedback, reviewed_at)
    SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.questionId'), json_extract(value, '$.text'),
      CAST(json_extract(value, '$.score') AS INTEGER), CAST(json_extract(value, '$.confidence') AS INTEGER),
      json_extract(value, '$.status'), json_extract(value, '$.feedback'), NULL
    FROM json_each(?)
    WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ?)
  `);

  const attemptsUsed = await attemptCount(d1, assignment.id, studentKey);
  if (assignment.max_attempts !== null && attemptsUsed >= assignment.max_attempts) return limitResponse(attemptsUsed, assignment.max_attempts);
  try {
    await d1.batch([
      d1.prepare(`
        INSERT INTO submissions
          (id, assignment_id, student_name, student_code, student_key, attempt_number,
           idempotency_key, score, max_score, status, submitted_at)
        SELECT ?, ?, ?, ?, ?,
          COALESCE((SELECT MAX(attempt_number) FROM submissions WHERE assignment_id = ? AND student_key = ?), 0) + 1,
          ?, ?, ?, 'graded', ?
      `).bind(submissionId, assignment.id, studentName, studentCode, studentKey, assignment.id, studentKey, idempotencyKey, score, maxScore, Date.now()),
      ...answerChunks.map(rows => insertAnswers.bind(submissionId, JSON.stringify(rows), submissionId)),
      d1.prepare("DELETE FROM submission_drafts WHERE assignment_id = ? AND student_key = ?").bind(assignment.id, studentKey),
    ]);
  } catch (cause) {
    const replay = await existingSubmission(d1, assignment.id, idempotencyKey);
    if (replay) {
      if (replay.student_key !== studentKey) return error("Эта попытка принадлежит другому ученику", 409);
      const latest = await currentAssignment(d1, assignment.id);
      return existingResponse(d1, replay, latest?.max_attempts ?? assignment.max_attempts);
    }
    const latest = await currentAssignment(d1, assignment.id);
    if (!latest || latest.status !== "active") return error("Задание не найдено или уже закрыто", 404);
    if (latest.due_at !== null && latest.due_at <= Date.now()) return error("Срок выполнения задания истёк", 410);
    const latestAttempts = await attemptCount(d1, assignment.id, studentKey);
    if (latest.max_attempts !== null && latestAttempts >= latest.max_attempts) return limitResponse(latestAttempts, latest.max_attempts);
    const message = cause instanceof Error ? cause.message : String(cause);
    if (message.includes("assignment_unavailable")) return error("Задание не найдено или уже закрыто", 404);
    if (message.includes("UNIQUE")) return error("Не удалось сохранить попытку. Отправьте работу ещё раз", 409);
    throw cause;
  }

  const saved = await existingSubmission(d1, assignment.id, idempotencyKey);
  if (!saved) return error("Не удалось сохранить попытку. Попробуйте ещё раз", 409);
  const latest = await currentAssignment(d1, assignment.id);
  return existingResponse(d1, saved, latest?.max_attempts ?? assignment.max_attempts, 201);
}
