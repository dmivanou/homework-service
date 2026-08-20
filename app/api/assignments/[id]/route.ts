import { getD1 } from "@/db";
import { error, json, readJson, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };
type StatusBody = { status?: "active" | "closed" };
type AssignmentRow = { id: string; status: string };

async function ownedAssignment(request: Request, id: string) {
  const teacher = await getTeacher(request);
  if (!teacher) return { teacher: null, assignment: null };
  const assignment = await getD1()
    .prepare("SELECT id, status FROM assignments WHERE id = ? AND teacher_id = ? LIMIT 1")
    .bind(id, teacher.id)
    .first<AssignmentRow>();
  return { teacher, assignment };
}

export async function PATCH(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { id } = await context.params;
  const { teacher, assignment } = await ownedAssignment(request, id);
  if (!teacher) return error("Требуется вход", 401);
  if (!assignment) return error("Задание не найдено", 404);

  const body = await readJson<StatusBody>(request);
  if (body?.status !== "active" && body?.status !== "closed") {
    return error("Допустимый статус: active или closed");
  }

  await getD1()
    .prepare("UPDATE assignments SET status = ? WHERE id = ? AND teacher_id = ?")
    .bind(body.status, id, teacher.id)
    .run();

  return json({ assignment: { id, status: body.status } });
}

export async function DELETE(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const { id } = await context.params;
  const { teacher, assignment } = await ownedAssignment(request, id);
  if (!teacher) return error("Требуется вход", 401);
  if (!assignment) return error("Задание не найдено", 404);

  const d1 = getD1();
  await d1.batch([
    d1.prepare("DELETE FROM answers WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id = ?)").bind(id),
    d1.prepare("DELETE FROM submissions WHERE assignment_id = ?").bind(id),
    d1.prepare("DELETE FROM questions WHERE assignment_id = ?").bind(id),
    d1.prepare("DELETE FROM assignments WHERE id = ? AND teacher_id = ?").bind(id, teacher.id),
  ]);

  return json({ deleted: true, id });
}
