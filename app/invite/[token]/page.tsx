import type { Metadata } from "next";
import { TeacherInvite } from "@/app/components/TeacherInvite";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = {
  title: "Приглашение преподавателя — Проверяй",
  description: "Создайте аккаунт преподавателя по одноразовому приглашению.",
  openGraph: { title: "Приглашение преподавателя — Проверяй", description: "Создайте аккаунт преподавателя по одноразовому приглашению.", images: [] },
  twitter: { title: "Приглашение преподавателя — Проверяй", description: "Создайте аккаунт преподавателя по одноразовому приглашению.", images: [] },
};

export default async function InvitePage({ params }: Props) {
  const { token } = await params;
  return <TeacherInvite token={token} />;
}
