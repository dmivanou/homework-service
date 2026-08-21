import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type StudentRow = {
  student_key: string;
  student_name: string;
  student_code: string | null;
  attempts: number;
  assignments_completed: number;
  score: number;
  max_score: number;
  last_submitted_at: number;
};

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const rows = await getD1().prepare(`
    WITH ranked AS (
      SELECT s.*,
        ROW_NUMBER() OVER (PARTITION BY s.student_key ORDER BY s.submitted_at DESC, s.id DESC) AS display_rank,
        ROW_NUMBER() OVER (PARTITION BY s.student_key, s.assignment_id ORDER BY s.submitted_at DESC, s.id DESC) AS assignment_rank
      FROM submissions s
      WHERE s.student_key IS NOT NULL AND s.student_key <> ''
    )
    SELECT student_key,
      MAX(CASE WHEN display_rank = 1 THEN student_name END) AS student_name,
      MAX(CASE WHEN display_rank = 1 THEN student_code END) AS student_code,
      COUNT(*) AS attempts,
      COUNT(DISTINCT assignment_id) AS assignments_completed,
      SUM(CASE WHEN assignment_rank = 1 THEN score ELSE 0 END) AS score,
      SUM(CASE WHEN assignment_rank = 1 THEN max_score ELSE 0 END) AS max_score,
      MAX(submitted_at) AS last_submitted_at
    FROM ranked
    GROUP BY student_key
    ORDER BY last_submitted_at DESC, student_key
  `).all<StudentRow>();
  return json({ students: rows.results.map(row => ({
    key: row.student_key,
    name: row.student_name,
    code: row.student_code,
    attempts: Number(row.attempts),
    submissions: Number(row.attempts),
    assignmentsCompleted: Number(row.assignments_completed),
    score: Number(row.score),
    maxScore: Number(row.max_score),
    lastSubmittedAt: row.last_submitted_at,
  })) });
}
