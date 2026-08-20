import { error, json } from "@/lib/api";
import { getTeacher } from "@/lib/auth";

export async function GET(request: Request) {
  const user = await getTeacher(request);
  return user ? json({ user }) : error("Требуется вход", 401);
}
