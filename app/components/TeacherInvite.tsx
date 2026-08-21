"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";

type Invite = { inviterName: string; expiresAt: number };

export function TeacherInvite({ token }: { token: string }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(`/api/public/teacher-invites/${encodeURIComponent(token)}`)
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setInvite(data.invite); })
      .catch(error => setMessage(error.message || "Приглашение недоступно"))
      .finally(() => setLoading(false));
  }, [token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, email, password, inviteToken: token }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось создать аккаунт");
      window.location.assign("/");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось создать аккаунт"); setBusy(false); }
  };

  return <main className="auth-page invite-page"><section className="auth-story"><div className="brand auth-brand"><span className="brand-mark">п</span><span>Проверяй</span></div><div><span className="ai-pill">ПРИГЛАШЕНИЕ ПРЕПОДАВАТЕЛЯ</span><h1>Общее рабочее<br />пространство</h1><p>Создайте собственный аккаунт. Все преподаватели видят общие задания, результаты и могут совместно ими управлять.</p></div><div className="auth-proof"><strong>✓</strong><span>Личный вход в общую систему<br /><small>Имя и пароль выбираете только вы</small></span></div></section><section className="auth-panel">{loading ? <div className="invite-status">Проверяем приглашение…</div> : invite ? <form onSubmit={submit}><span className="modal-step">ПРИГЛАСИЛ: {invite.inviterName}</span><h2>Создайте аккаунт</h2><p>Приглашение одноразовое и действует до {new Date(invite.expiresAt).toLocaleDateString("ru-RU")}.</p><label>Имя<input value={name} onChange={event => setName(event.target.value)} placeholder="Светлана" autoComplete="name" required /></label><label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="teacher@example.com" autoComplete="email" required /></label><label>Пароль<input type="password" minLength={8} value={password} onChange={event => setPassword(event.target.value)} placeholder="Минимум 8 символов" autoComplete="new-password" required /></label>{message && <div className="form-error">{message}</div>}<button className="primary auth-submit" disabled={busy}>{busy ? "Создаём…" : "Создать аккаунт →"}</button></form> : <div className="invite-status"><span>!</span><h2>Приглашение недоступно</h2><p>{message}</p><Link href="/">Перейти ко входу</Link></div>}</section></main>;
}
