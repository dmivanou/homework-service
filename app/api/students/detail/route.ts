import { getD1 } from "@/db";
import { error, json, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { scorePercent, validStudentIdentity } from "@/lib/students";

type SummaryRow = { student_name: string; student_code: string | null; attempts: number; assignments_completed: number; score: number; max_score: number; last_submitted_at: number };
type HistoryRow = { id: string; assignment_id: string; title: string; subject: string; group_name: string; owner_name: string; score: number; max_score: number; status: "graded" | "review"; submitted_at: number; attempt_number: number; max_attempts: number | null };
type TrendRow = { id: string; assignment_id: string; title: string; score: number; max_score: number; submitted_at: number };

export async function GET(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const studentKey = new URL(request.url).searchParams.get("key") ?? "";
  if (!validStudentIdentity(studentKey)) return error("Некорректный идентификатор ученика");
  const d1 = getD1();
  const summary = await d1.prepare(`
    WITH ranked AS (
      SELECT s.*, ROW_NUMBER() OVER (ORDER BY submitted_at DESC, id DESC) AS display_rank,
        ROW_NUMBER() OVER (PARTITION BY assignment_id ORDER BY submitted_at DESC, id DESC) AS assignment_rank
      FROM submissions s WHERE student_key = ?
    )
    SELECT MAX(CASE WHEN display_rank = 1 THEN student_name END) AS student_name,
      MAX(CASE WHEN display_rank = 1 THEN student_code END) AS student_code,
      COUNT(*) AS attempts, COUNT(DISTINCT assignment_id) AS assignments_completed,
      SUM(CASE WHEN assignment_rank = 1 THEN score ELSE 0 END) AS score,
      SUM(CASE WHEN assignment_rank = 1 THEN max_score ELSE 0 END) AS max_score,
      MAX(submitted_at) AS last_submitted_at
    FROM ranked
  `).bind(studentKey).first<SummaryRow>();
  if (!summary || Number(summary.attempts) === 0) return error("Ученик не найден", 404);

  const history = await d1.prepare(`
    SELECT s.id, s.assignment_id, a.title, a.subject, a.group_name, t.name AS owner_name,
      s.score, s.max_score, s.status, s.submitted_at, s.attempt_number, a.max_attempts
    FROM submissions s
    JOIN assignments a ON a.id = s.assignment_id
    JOIN teachers t ON t.id = a.teacher_id
    WHERE s.student_key = ?
    ORDER BY s.submitted_at DESC, s.id DESC
    LIMIT 200
  `).bind(studentKey).all<HistoryRow>();
  const trend = await d1.prepare(`
    WITH latest AS (
      SELECT s.id, s.assignment_id, a.title, s.score, s.max_score, s.submitted_at,
        ROW_NUMBER() OVER (PARTITION BY s.assignment_id ORDER BY s.submitted_at DESC, s.id DESC) AS attempt_rank
      FROM submissions s JOIN assignments a ON a.id = s.assignment_id
      WHERE s.student_key = ?
    )
    SELECT id, assignment_id, title, score, max_score, submitted_at
    FROM latest WHERE attempt_rank = 1
    ORDER BY submitted_at DESC, id DESC
    LIMIT 12
  `).bind(studentKey).all<TrendRow>();

  const trendItems = trend.results.reverse().map(item => ({ submissionId: item.id, assignmentId: item.assignment_id, title: item.title, submittedAt: item.submitted_at, percent: scorePercent(Number(item.score), Number(item.max_score)) }));
  return json({
    student: {
      key: studentKey,
      name: summary.student_name,
      code: summary.student_code,
      attempts: Number(summary.attempts),
      assignmentsCompleted: Number(summary.assignments_completed),
      score: Number(summary.score),
      maxScore: Number(summary.max_score),
      averagePercent: scorePercent(Number(summary.score), Number(summary.max_score)),
      lastSubmittedAt: summary.last_submitted_at,
    },
    trend: trendItems,
    history: history.results.map(item => ({
      submissionId: item.id,
      assignmentId: item.assignment_id,
      title: item.title,
      subject: item.subject,
      groupName: item.group_name,
      ownerName: item.owner_name,
      score: Number(item.score),
      maxScore: Number(item.max_score),
      percent: scorePercent(Number(item.score), Number(item.max_score)),
      status: item.status,
      submittedAt: item.submitted_at,
      attemptNumber: Number(item.attempt_number),
      maxAttempts: item.max_attempts,
    })),
  });
}

export async function DELETE(request: Request) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const studentKey = new URL(request.url).searchParams.get("key") ?? "";
  if (!validStudentIdentity(studentKey)) return error("Некорректный идентификатор ученика");
  const d1 = getD1();
  const existing = await d1.prepare("SELECT COUNT(*) AS attempts FROM submissions WHERE student_key = ?")
    .bind(studentKey)
    .first<{ attempts: number }>();
  const attempts = Number(existing?.attempts ?? 0);
  if (!attempts) return error("Ученик не найден", 404);
  await d1.batch([
    d1.prepare("DELETE FROM answers WHERE submission_id IN (SELECT id FROM submissions WHERE student_key = ?)").bind(studentKey),
    d1.prepare("DELETE FROM submissions WHERE student_key = ?").bind(studentKey),
    d1.prepare("DELETE FROM submission_drafts WHERE student_key = ?").bind(studentKey),
  ]);
  return json({ deleted: true, attempts });
}
