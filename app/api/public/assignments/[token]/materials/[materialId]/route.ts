import { getD1, getMaterialsStore } from "@/db";
import { error } from "@/lib/api";
import { materialDisposition } from "@/lib/materials";

type Context = { params: Promise<{ token: string; materialId: string }> };
type MaterialRow = { assignment_id: string; status: string; due_at: number | null; object_key: string; filename: string; content_type: string; size: number };

export async function GET(_request: Request, context: Context) {
  const { token, materialId } = await context.params;
  const d1 = getD1();
  const material = await d1.prepare(`
    SELECT a.id AS assignment_id, a.status, a.due_at, m.object_key, m.filename, m.content_type, m.size
    FROM assignments a
    JOIN assignment_materials m ON m.assignment_id = a.id
    WHERE a.public_token = ? AND m.id = ?
    LIMIT 1
  `).bind(token, materialId).first<MaterialRow>();
  if (!material || material.status !== "active") return error("Файл не найден", 404);
  if (material.due_at !== null && material.due_at <= Date.now()) {
    await d1.prepare("UPDATE assignments SET status = 'closed' WHERE id = ? AND status = 'active'").bind(material.assignment_id).run();
    return error("Срок выполнения задания истёк", 410);
  }
  const body = await getMaterialsStore().get(material.object_key, "arrayBuffer");
  if (!body) return error("Файл временно недоступен", 503);
  return new Response(body, { headers: { "Content-Type": material.content_type, "Content-Length": String(material.size), "Content-Disposition": materialDisposition(material.filename), "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
