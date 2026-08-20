import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type StudentRow = { student_name: string; student_code: string | null; submissions: number; score: number; max_score: number; last_submitted_at: number };

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const rows = await getD1().prepare(`
    SELECT s.student_name, s.student_code, COUNT(*) AS submissions, SUM(s.score) AS score,
      SUM(s.max_score) AS max_score, MAX(s.submitted_at) AS last_submitted_at
    FROM submissions s JOIN assignments a ON a.id = s.assignment_id
    WHERE a.teacher_id = ?
    GROUP BY LOWER(s.student_name), COALESCE(s.student_code, '')
    ORDER BY last_submitted_at DESC
  `).bind(teacher.id).all<StudentRow>();
  return json({ students: rows.results.map(row => ({ name: row.student_name, code: row.student_code, submissions: Number(row.submissions), score: Number(row.score), maxScore: Number(row.max_score), lastSubmittedAt: row.last_submitted_at })) });
}
