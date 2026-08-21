import type { Metadata } from "next";
import { PasswordReset } from "@/app/components/PasswordReset";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = {
  title: "Восстановление доступа — Проверяй",
  description: "Задайте новый пароль преподавателя по одноразовой ссылке.",
  openGraph: { title: "Восстановление доступа — Проверяй", description: "Задайте новый пароль преподавателя.", images: [] },
  twitter: { title: "Восстановление доступа — Проверяй", description: "Задайте новый пароль преподавателя.", images: [] },
};

export default async function ResetPasswordPage({ params }: Props) {
  const { token } = await params;
  return <PasswordReset token={token} />;
}
