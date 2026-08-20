import type { Metadata } from "next";
import { getD1 } from "@/db";
import { StudentAssignment } from "@/app/components/StudentAssignment";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  try {
    const { token } = await params;
    const row = await getD1().prepare("SELECT title, subject, group_name FROM assignments WHERE public_token = ? LIMIT 1").bind(token).first<{ title: string; subject: string; group_name: string }>();
    if (row) { const description = `${row.subject} · ${row.group_name}. Откройте и отправьте ответы преподавателю.`; return { title: `${row.title} — Проверяй`, description, openGraph: { title: row.title, description, images: [] }, twitter: { title: row.title, description, images: [] } }; }
  } catch { /* the client page will show a precise loading error */ }
  return { title: "Задание — Проверяй", description: "Откройте задание и отправьте ответы преподавателю.", openGraph: { images: [] }, twitter: { images: [] } };
}

export default async function TaskPage({ params }: Props) { const { token } = await params; return <StudentAssignment token={token} />; }
