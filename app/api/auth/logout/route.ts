import { error, json, sameOrigin } from "@/lib/api";
import { clearSession } from "@/lib/auth";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Недопустимый источник запроса", 403);
  return json({ ok: true }, 200, { "Set-Cookie": await clearSession(request) });
}
