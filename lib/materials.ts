export const MAX_MATERIAL_FILES = 5;
export const MAX_MATERIAL_SIZE = 8 * 1024 * 1024;

export type MaterialKind = "pdf" | "image";

export type MaterialInfo = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  kind: MaterialKind;
  url: string;
};

function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

export function detectMaterialType(bytes: Uint8Array): { contentType: string; kind: MaterialKind } | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { contentType: "application/pdf", kind: "pdf" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { contentType: "image/jpeg", kind: "image" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { contentType: "image/png", kind: "image" };
  if (bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes.slice(8), [0x57, 0x45, 0x42, 0x50])) return { contentType: "image/webp", kind: "image" };
  return null;
}

export function safeFilename(value: string) {
  const cleaned = value.replace(/[\r\n\0]/g, "").trim().slice(0, 180);
  return cleaned || "material";
}

export function materialDisposition(filename: string) {
  return `inline; filename*=UTF-8''${encodeURIComponent(safeFilename(filename))}`;
}
