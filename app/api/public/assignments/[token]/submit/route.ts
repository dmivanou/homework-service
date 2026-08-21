import { getD1 } from "@/db";
import { cleanText, error, json, readJson, sameOrigin } from "@/lib/api";
import { gradeAnswer, normalizeAnswer } from "@/lib/grading";
import { uniqueOptions } from "@/lib/questions";

type Context = { params: Promise<{ token: string }> };
type Body = { studentName?: string; studentCode?: string; answers?: Array<{ questionId?: string; text?: string }> };
type AssignmentRow = { id: string; status: string; due_at: number | null };
type QuestionRow = { id: string; type: "test" | "text"; correct_answer: string; options_json: string; accepted_answers_json: string; points: number };

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { token } = await context.params; const body = await readJson<Body>(request);
  const studentName = cleanText(body?.studentName, 100); const studentCode = cleanText(body?.studentCode, 40) || null;
  if (studentName.length < 2) return error("Укажите имя и фамилию");
  const submittedAnswers = Array.isArray(body?.answers) ? body.answers : [];
  const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, status, due_at FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<AssignmentRow>();
  if (!assignment || assignment.status !== "active") return error("Задание не найдено или уже закрыто", 404);
  if (assignment.due_at !== null && assignment.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(assignment.id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  const questions = await d1.prepare("SELECT id, type, correct_answer, options_json, accepted_answers_json, points FROM questions WHERE assignment_id = ? ORDER BY sort_order").bind(assignment.id).all<QuestionRow>();
  if (!questions.results.length) return error("В задании нет вопросов", 409);

  const questionIds = new Set(questions.results.map(question => question.id));
  const submittedIds = submittedAnswers.map(answer => typeof answer.questionId === "string" ? answer.questionId : "");
  if (submittedAnswers.length !== questions.results.length || new Set(submittedIds).size !== submittedIds.length || submittedIds.some(id => !questionIds.has(id))) return error("Неверный набор ответов");
  const answerMap = new Map(submittedAnswers.map(answer => [answer.questionId, cleanText(answer.text, 2000)]));
  if (questions.results.some(question => !answerMap.get(question.id))) return error("Ответьте на все вопросы");
  if (questions.results.some(question => question.type === "test" && !uniqueOptions(JSON.parse(question.options_json)).some(option => normalizeAnswer(option) === normalizeAnswer(answerMap.get(question.id) ?? "")))) return error("Выбран неизвестный вариант ответа");
  const graded = questions.results.map(question => {
    const text = answerMap.get(question.id) ?? "";
    const result = gradeAnswer({ type: question.type, answer: text, correctAnswer: question.correct_answer, acceptedAnswers: JSON.parse(question.accepted_answers_json), points: question.points });
    return { id: crypto.randomUUID(), questionId: question.id, text, ...result, points: question.points };
  });
  const submissionId = crypto.randomUUID(); const score = graded.reduce((sum, item) => sum + item.score, 0); const maxScore = graded.reduce((sum, item) => sum + item.points, 0);
  const answerRows = graded.map(item => ({
    id: item.id,
    questionId: item.questionId,
    text: item.text,
    score: item.score,
    confidence: item.confidence,
    status: item.status,
    feedback: item.feedback,
  }));
  const answerChunks = Array.from({ length: Math.ceil(answerRows.length / 40) }, (_, index) => answerRows.slice(index * 40, (index + 1) * 40));
  const insertAnswers = d1.prepare(`
    INSERT INTO answers (id, submission_id, question_id, answer_text, score, confidence, status, feedback, reviewed_at)
    SELECT
      json_extract(value, '$.id'),
      ?,
      json_extract(value, '$.questionId'),
      json_extract(value, '$.text'),
      CAST(json_extract(value, '$.score') AS INTEGER),
      CAST(json_extract(value, '$.confidence') AS INTEGER),
      json_extract(value, '$.status'),
      json_extract(value, '$.feedback'),
      NULL
    FROM json_each(?)
  `);
  await d1.batch([
    d1.prepare("INSERT INTO submissions (id, assignment_id, student_name, student_code, score, max_score, status, submitted_at) VALUES (?, ?, ?, ?, ?, ?, 'graded', ?)").bind(submissionId, assignment.id, studentName, studentCode, score, maxScore, Date.now()),
    ...answerChunks.map(rows => insertAnswers.bind(submissionId, JSON.stringify(rows))),
  ]);
  return json({ submission: { id: submissionId, score, maxScore, status: "graded", answers: graded.map(item => ({ questionId: item.questionId, status: item.status, score: item.score, confidence: item.confidence, feedback: item.feedback })) } }, 201);
}
