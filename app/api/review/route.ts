import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type ReviewRow = { id: string; submission_id: string; student_name: string; assignment_title: string; question: string; answer_text: string; correct_answer: string; confidence: number; points: number; submitted_at: number };

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const result = await getD1().prepare(`
    SELECT ans.id, ans.submission_id, s.student_name, a.title AS assignment_title, q.prompt AS question,
      ans.answer_text, q.correct_answer, ans.confidence, q.points, s.submitted_at
    FROM answers ans
    JOIN submissions s ON s.id = ans.submission_id
    JOIN questions q ON q.id = ans.question_id
    JOIN assignments a ON a.id = s.assignment_id
    WHERE a.teacher_id = ? AND ans.status = 'review'
    ORDER BY s.submitted_at DESC
  `).bind(teacher.id).all<ReviewRow>();
  return json({ items: result.results.map(row => ({ id: row.id, submissionId: row.submission_id, studentName: row.student_name, assignmentTitle: row.assignment_title, question: row.question, answerText: row.answer_text, correctAnswer: row.correct_answer, confidence: row.confidence, points: row.points, submittedAt: row.submitted_at })) });
}
