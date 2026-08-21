"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";

type ResetInfo = { name: string; email: string; expiresAt: number };

export function PasswordReset({ token }: { token: string }) {
  const [info, setInfo] = useState<ResetInfo | null>(null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(`/api/public/password-resets/${encodeURIComponent(token)}`)
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setInfo(data.reset); })
      .catch(error => setMessage(error.message || "Ссылка восстановления недоступна"))
      .finally(() => setLoading(false));
  }, [token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirmation) { setMessage("Пароли не совпадают"); return; }
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/public/password-resets/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось изменить пароль");
      window.location.assign("/");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось изменить пароль");
      setBusy(false);
    }
  };

  return <main className="auth-page invite-page"><section className="auth-story"><div className="brand auth-brand"><span className="brand-mark">п</span><span>Проверяй</span></div><div><span className="ai-pill">ВОССТАНОВЛЕНИЕ ДОСТУПА</span><h1>Задайте новый<br />пароль</h1><p>Ссылка одноразовая. После смены пароля все старые сеансы будут завершены.</p></div><div className="auth-proof"><strong>✓</strong><span>Защищённое восстановление<br /><small>Ссылка действует только 30 минут</small></span></div></section><section className="auth-panel">{loading ? <div className="invite-status">Проверяем ссылку…</div> : info ? <form onSubmit={submit}><span className="modal-step">АККАУНТ: {info.email}</span><h2>Новый пароль</h2><p>{info.name}, придумайте новый пароль длиной не менее 8 символов.</p><label>Новый пароль<input type="password" minLength={8} value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" required /></label><label>Повторите пароль<input type="password" minLength={8} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" required /></label>{message && <div className="form-error">{message}</div>}<button className="primary auth-submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить пароль →"}</button></form> : <div className="invite-status"><span>!</span><h2>Ссылка недоступна</h2><p>{message}</p><Link href="/">Перейти ко входу</Link></div>}</section></main>;
}
