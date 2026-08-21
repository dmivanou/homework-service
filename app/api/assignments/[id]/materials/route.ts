import { getD1, getMaterialsStore } from "@/db";
import { error, json, sameOrigin } from "@/lib/api";
import { getTeacher } from "@/lib/auth";
import { detectMaterialType, MAX_MATERIAL_FILES, MAX_MATERIAL_SIZE, safeFilename } from "@/lib/materials";

type Context = { params: Promise<{ id: string }> };
type AssignmentRow = { id: string; public_token: string };

export async function POST(request: Request, context: Context) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  const teacher = await getTeacher(request);
  if (!teacher) return error("Требуется вход", 401);
  const { id } = await context.params;
  const d1 = getD1();
  const assignment = await d1.prepare("SELECT id, public_token FROM assignments WHERE id = ? LIMIT 1").bind(id).first<AssignmentRow>();
  if (!assignment) return error("Задание не найдено", 404);
  const count = await d1.prepare("SELECT COUNT(*) AS total FROM assignment_materials WHERE assignment_id = ?").bind(id).first<{ total: number }>();
  if (Number(count?.total ?? 0) >= MAX_MATERIAL_FILES) return error(`Можно прикрепить не более ${MAX_MATERIAL_FILES} файлов`);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return error("Выберите файл памятки");
  if (!file.size) return error("Файл пуст");
  if (file.size > MAX_MATERIAL_SIZE) return error("Размер файла не должен превышать 8 МБ");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectMaterialType(bytes);
  if (!detected) return error("Поддерживаются PDF, JPG, PNG и WebP");

  const materialId = crypto.randomUUID();
  const objectKey = `assignments/${id}/${materialId}`;
  const filename = safeFilename(file.name);
  const sortOrder = Number(count?.total ?? 0);
  const store = getMaterialsStore();
  await store.put(objectKey, bytes, { metadata: { contentType: detected.contentType, filename } });
  try {
    await d1.prepare(`
      INSERT INTO assignment_materials (id, assignment_id, sort_order, object_key, filename, content_type, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(materialId, id, sortOrder, objectKey, filename, detected.contentType, file.size, Date.now()).run();
  } catch (cause) {
    await store.delete(objectKey);
    throw cause;
  }

  return json({ material: { id: materialId, filename, contentType: detected.contentType, size: file.size, kind: detected.kind, url: `/api/assignments/${encodeURIComponent(id)}/materials/${encodeURIComponent(materialId)}` } }, 201);
}
