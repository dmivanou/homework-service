import { getD1, getMaterialsStore } from "@/db";
import { error, json, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { materialDisposition } from "@/lib/materials";

type Context = { params: Promise<{ id: string; materialId: string }> };
type MaterialRow = { id: string; object_key: string; filename: string; content_type: string; size: number };

async function findMaterial(id: string, materialId: string) {
  return getD1().prepare(`
    SELECT m.id, m.object_key, m.filename, m.content_type, m.size
    FROM assignment_materials m
    JOIN assignments a ON a.id = m.assignment_id
    WHERE a.id = ? AND m.id = ?
    LIMIT 1
  `).bind(id, materialId).first<MaterialRow>();
}

export async function GET(request: Request, context: Context) {
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const { id, materialId } = await context.params;
  const material = await findMaterial(id, materialId);
  if (!material) return error("Файл не найден", 404);
  const body = await getMaterialsStore().get(material.object_key, "arrayBuffer");
  if (!body) return error("Файл временно недоступен", 503);
  return new Response(body, { headers: { "Content-Type": material.content_type, "Content-Length": String(material.size), "Content-Disposition": materialDisposition(material.filename), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

export async function DELETE(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const { id, materialId } = await context.params;
  const material = await findMaterial(id, materialId);
  if (!material) return error("Файл не найден", 404);
  await getMaterialsStore().delete(material.object_key);
  await getD1().prepare("DELETE FROM assignment_materials WHERE id = ? AND assignment_id = ?").bind(materialId, id).run();
  return json({ deleted: true, id: materialId });
}
