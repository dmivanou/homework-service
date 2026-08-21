import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };
type AssignmentRow = { id: string; title: string };
type SubmissionRow = {
  id: string;
  student_name: string;
  student_code: string | null;
  score: number;
  max_score: number;
  status: "graded" | "review";
  submitted_at: number;
  attempt_number: number;
};
type AnswerRow = {
  id: string;
  submission_id: string;
  question_id: string;
  sort_order: number;
  prompt: string;
  correct_answer: string;
  answer_text: string;
  score: number;
  points: number;
  confidence: number;
  status: "correct" | "incorrect" | "review";
  feedback: string;
};

export async function GET(request: Request, context: Context) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const { id } = await context.params;
  const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, title FROM assignments WHERE id = ? LIMIT 1")
    .bind(id).first<AssignmentRow>();
  if (!assignment) return error("Задание не найдено", 404);

  const submissions = await d1.prepare(`
    SELECT id, student_name, student_code, score, max_score, status, submitted_at, attempt_number
    FROM submissions
    WHERE assignment_id = ?
    ORDER BY submitted_at DESC
    LIMIT 200
  `).bind(id).all<SubmissionRow>();

  const answers = await d1.prepare(`
    SELECT ans.id, ans.submission_id, ans.question_id, q.sort_order, q.prompt, q.correct_answer,
      ans.answer_text, ans.score, q.points, ans.confidence, ans.status, ans.feedback
    FROM answers ans
    JOIN questions q ON q.id = ans.question_id
    JOIN submissions s ON s.id = ans.submission_id
    WHERE s.id IN (
      SELECT id FROM submissions WHERE assignment_id = ? ORDER BY submitted_at DESC LIMIT 200
    )
    ORDER BY s.submitted_at DESC, q.sort_order
  `).bind(id).all<AnswerRow>();

  const answersBySubmission = new Map<string, AnswerRow[]>();
  for (const answer of answers.results) {
    const items = answersBySubmission.get(answer.submission_id) ?? [];
    items.push(answer);
    answersBySubmission.set(answer.submission_id, items);
  }

  return json({
    assignment: { id: assignment.id, title: assignment.title },
    submissions: submissions.results.map(submission => ({
      id: submission.id,
      studentName: submission.student_name,
      studentCode: submission.student_code,
      score: Number(submission.score),
      maxScore: Number(submission.max_score),
      status: submission.status,
      submittedAt: submission.submitted_at,
      attemptNumber: Number(submission.attempt_number),
      answers: (answersBySubmission.get(submission.id) ?? []).map(answer => ({
        id: answer.id,
        questionId: answer.question_id,
        sortOrder: answer.sort_order,
        prompt: answer.prompt,
        correctAnswer: answer.correct_answer,
        answerText: answer.answer_text,
        score: Number(answer.score),
        points: Number(answer.points),
        confidence: Number(answer.confidence),
        status: answer.status,
        feedback: answer.feedback,
      })),
    })),
  });
}
