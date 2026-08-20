"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type View = "overview" | "assignments" | "review" | "students";
type User = { id: string; email: string; name: string; role: "admin" | "teacher" };
type Assignment = { id: string; publicToken: string; title: string; subject: string; groupName: string; dueAt: number | null; status: string; createdAt: number; submitted: number; review: number; questionCount: number };
type ReviewItem = { id: string; submissionId: string; studentName: string; assignmentTitle: string; question: string; answerText: string; correctAnswer: string; confidence: number; points: number; submittedAt: number };
type Student = { name: string; code: string | null; submissions: number; score: number; maxScore: number; lastSubmittedAt: number };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос");
  return data;
}

const NavIcon = ({ children }: { children: React.ReactNode }) => <span className="nav-icon" aria-hidden="true">{children}</span>;

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [view, setView] = useState<View>("overview");
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [reviewItems, setReviewItems] = useState<ReviewItem[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteUrl, setInviteUrl] = useState("");
  const [toast, setToast] = useState("");
  const [installEvent, setInstallEvent] = useState<Event | null>(null);

  const loadData = useCallback(async () => {
    const [taskData, reviewData, studentData] = await Promise.all([
      api<{ assignments: Assignment[] }>("/api/assignments"), api<{ items: ReviewItem[] }>("/api/review"), api<{ students: Student[] }>("/api/students"),
    ]);
    setAssignments(taskData.assignments); setReviewItems(reviewData.items); setStudents(studentData.students);
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    api<{ user: User }>("/api/auth/me").then(data => { setUser(data.user); return loadData(); }).catch(() => undefined).finally(() => setAuthLoading(false));
    const onInstall = (event: Event) => { event.preventDefault(); setInstallEvent(event); };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, [loadData]);

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 2800); return () => window.clearTimeout(timer); }, [toast]);

  if (authLoading) return <LoadingScreen />;
  if (!user) return <AuthScreen onAuthenticated={(next) => { setUser(next); loadData().catch(error => setToast(error.message)); }} />;

  const installApp = async () => { if (installEvent) { await (installEvent as Event & { prompt: () => Promise<void> }).prompt(); setInstallEvent(null); } else setToast("Откройте меню браузера и выберите «Установить приложение»"); };
  const share = async (assignment: Assignment) => {
    const url = `${window.location.origin}/task/${assignment.publicToken}`;
    try { await navigator.clipboard.writeText(url); setToast("Ссылка для учеников скопирована"); } catch { window.open(url, "_blank", "noopener,noreferrer"); }
  };
  const logout = async () => { await api("/api/auth/logout", { method: "POST", body: "{}" }); setUser(null); };
  const inviteTeacher = async () => {
    try {
      const data = await api<{ invite: { token: string } }>("/api/teacher-invites", { method: "POST", body: "{}" });
      const url = `${window.location.origin}/invite/${data.invite.token}`;
      setInviteUrl(url);
      await navigator.clipboard.writeText(url).catch(() => undefined);
      setToast("Ссылка-приглашение создана и скопирована");
    } catch (error) { setToast(error instanceof Error ? error.message : "Не удалось создать приглашение"); }
  };
  const totalSubmissions = assignments.reduce((sum, item) => sum + item.submitted, 0);

  return <main className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={() => setView("overview")}><span className="brand-mark">п</span><span>Проверяй</span></button>
      <nav aria-label="Главная навигация">
        <NavButton active={view === "overview"} onClick={() => setView("overview")} icon="⌂" label="Обзор" />
        <NavButton active={view === "assignments"} onClick={() => setView("assignments")} icon="▤" label="Задания" />
        <NavButton active={view === "review"} onClick={() => setView("review")} icon="✓" label="Проверка" badge={reviewItems.length} />
        <NavButton active={view === "students"} onClick={() => setView("students")} icon="♙" label="Ученики" />
      </nav>
      <div className="sidebar-bottom"><button className="install-link" onClick={installApp}><NavIcon>↓</NavIcon>Установить PWA</button><div className="profile"><div className="avatar">{initials(user.name)}</div><div><strong>{user.name}</strong><span>{user.email}</span></div><button onClick={logout} aria-label="Выйти">↪</button></div></div>
    </aside>
    <section className="workspace">
      <header className="topbar"><div><p className="eyebrow">РАБОЧЕЕ ПРОСТРАНСТВО</p><h1>{view === "overview" ? `Добрый день, ${user.name.split(" ")[0]}!` : view === "assignments" ? "Задания" : view === "review" ? "Проверка ответов" : "Ученики"}</h1></div><div className="top-actions">{user.role === "admin" && <button className="invite-action" onClick={inviteTeacher}>＋ Преподаватель</button>}<button className="primary" onClick={() => setCreateOpen(true)}>＋ Новое задание</button></div></header>
      {view === "overview" && <Overview assignments={assignments} reviewCount={reviewItems.length} students={students} onCreate={() => setCreateOpen(true)} onReview={() => setView("review")} onShare={share} />}
      {view === "assignments" && <Assignments assignments={assignments} onCreate={() => setCreateOpen(true)} onShare={share} />}
      {view === "review" && <Review items={reviewItems} onResolve={async (id, decision) => { await api(`/api/review/${id}`, { method: "PATCH", body: JSON.stringify({ decision }) }); setReviewItems(items => items.filter(item => item.id !== id)); setToast(decision === "correct" ? "Ответ засчитан" : "Ответ не засчитан"); await loadData(); }} />}
      {view === "students" && <Students students={students} submissions={totalSubmissions} />}
    </section>
    {createOpen && <CreateTask onClose={() => setCreateOpen(false)} onCreate={async payload => { const data = await api<{ assignment: Assignment }>("/api/assignments", { method: "POST", body: JSON.stringify(payload) }); setAssignments(items => [data.assignment, ...items]); setCreateOpen(false); setView("assignments"); setToast("Задание создано — ссылка готова"); }} />}
    {inviteUrl && <InviteModal url={inviteUrl} onClose={() => setInviteUrl("")} onCopy={async () => { await navigator.clipboard.writeText(inviteUrl); setToast("Ссылка скопирована"); }} />}
    {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
  </main>;
}

function LoadingScreen() { return <main className="loading-page"><span className="brand-mark">п</span><p>Загружаем рабочее пространство…</p></main>; }

function InviteModal({ url, onClose, onCopy }: { url: string; onClose: () => void; onCopy: () => Promise<void> }) {
  return <div className="modal-backdrop"><section className="modal invite-modal"><header><div><span className="modal-step">ОДНОРАЗОВОЕ ПРИГЛАШЕНИЕ</span><h2>Новый преподаватель</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><div className="invite-content"><p>Отправьте эту ссылку Свете. Она сама укажет имя, email и пароль. Приглашение действует 7 дней и только один раз.</p><input value={url} readOnly aria-label="Ссылка-приглашение" /><button className="primary" onClick={onCopy}>Скопировать ссылку</button></div></section></div>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: User) => void }) {
  const [mode, setMode] = useState<"register" | "login">("login"); const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setMessage(""); try { const data = await api<{ user: User }>(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify({ name, email, password }) }); onAuthenticated(data.user); } catch (error) { const text = error instanceof Error ? error.message : "Не удалось войти"; setMessage(text); if (text.includes("уже зарегистрирован")) setMode("login"); } finally { setBusy(false); } };
  return <main className="auth-page"><section className="auth-story"><div className="brand auth-brand"><span className="brand-mark">п</span><span>Проверяй</span></div><div><span className="ai-pill">ДЛЯ ПРЕПОДАВАТЕЛЯ</span><h1>Домашние задания<br />без рутины</h1><p>Создавайте задания, делитесь одной ссылкой и проверяйте только спорные ответы.</p></div><div className="auth-proof"><strong>✓</strong><span>Тесты проверяются автоматически<br /><small>Данные хранятся в общей защищённой базе</small></span></div></section><section className="auth-panel"><form onSubmit={submit}><span className="modal-step">{mode === "register" ? "ПЕРВЫЙ ЗАПУСК" : "СНОВА ЗДРАВСТВУЙТЕ"}</span><h2>{mode === "register" ? "Создайте аккаунт" : "Войдите в аккаунт"}</h2><p>{mode === "register" ? "Первый аккаунт станет владельцем приложения." : "Используйте данные преподавателя."}</p>{mode === "register" && <label>Имя<input value={name} onChange={event => setName(event.target.value)} placeholder="Светлана" autoComplete="name" /></label>}<label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="teacher@example.com" autoComplete="email" /></label><label>Пароль<input type="password" minLength={8} value={password} onChange={event => setPassword(event.target.value)} placeholder="Минимум 8 символов" autoComplete={mode === "register" ? "new-password" : "current-password"} /></label>{message && <div className="form-error">{message}</div>}<button className="primary auth-submit" disabled={busy}>{busy ? "Подождите…" : mode === "register" ? "Создать аккаунт →" : "Войти →"}</button><button type="button" className="auth-switch" onClick={() => { setMode(mode === "register" ? "login" : "register"); setMessage(""); }}>{mode === "register" ? "Аккаунт уже есть? Войти" : "Первый запуск? Создать владельца"}</button></form></section></main>;
}

function NavButton({ active, onClick, icon, label, badge }: { active: boolean; onClick: () => void; icon: string; label: string; badge?: number }) { return <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}><NavIcon>{icon}</NavIcon>{label}{badge ? <b>{badge}</b> : null}</button>; }

function Overview({ assignments, reviewCount, students, onCreate, onReview, onShare }: { assignments: Assignment[]; reviewCount: number; students: Student[]; onCreate: () => void; onReview: () => void; onShare: (assignment: Assignment) => void }) {
  return <div className="content-grid"><div className="main-column"><section className="hero-card"><div className="hero-copy"><span className="ai-pill">✦ СЕРВЕРНАЯ ПРОВЕРКА</span><h2>Верните себе время<br />для самого важного</h2><p>Тесты проверяются автоматически. Неоднозначные короткие ответы система отправляет вам.</p><button onClick={onCreate}>Создать задание <span>→</span></button></div><div className="hero-visual" aria-hidden="true"><div className="paper paper-back"><span /><span /><span /></div><div className="paper paper-front"><i>✓</i><b>{assignments.length || "0"}</b><small>активных заданий</small><span /><span /></div><div className="spark one">✦</div></div></section><TaskSection assignments={assignments.slice(0, 4)} onShare={onShare} onCreate={onCreate} /></div><aside className="right-column"><section className="review-card"><div className="review-top"><span>✓</span><div><strong>{reviewCount}</strong><small>ответов ждут вас</small></div></div><p>Посмотрите только формулировки, которые нельзя оценить однозначно.</p><button onClick={onReview}>Перейти к проверке <span>→</span></button></section><section className="activity-card"><div className="section-heading compact"><div><h3>Последние ученики</h3></div></div>{students.length ? students.slice(0, 3).map((student, index) => <Activity key={`${student.name}-${index}`} student={student} tone={["purple", "coral", "blue"][index]} />) : <p className="quiet-copy">Ученики появятся после первой отправленной работы.</p>}</section><section className="tip"><span>✦</span><div><strong>Быстрый совет</strong><p>Скопируйте ссылку задания и отправьте её в классный чат.</p></div></section></aside></div>;
}

function TaskSection({ assignments, onShare, onCreate }: { assignments: Assignment[]; onShare: (assignment: Assignment) => void; onCreate: () => void }) { return <section className="section-block"><div className="section-heading"><div><h3>Активные задания</h3><p>Данные синхронизируются между всеми устройствами</p></div></div>{assignments.length ? <div className="task-list">{assignments.map(item => <TaskCard key={item.id} assignment={item} onShare={onShare} />)}</div> : <EmptyTasks onCreate={onCreate} />}</section>; }

function TaskCard({ assignment, onShare }: { assignment: Assignment; onShare: (assignment: Assignment) => void }) { return <article className="task-card"><div className="subject-icon lavender">{assignment.questionCount}</div><div className="task-info"><div className="task-title"><h4>{assignment.title}</h4><span className={`status ${assignment.review ? "review" : "live"}`}>{assignment.review ? `${assignment.review} на проверке` : "Активно"}</span></div><p>{assignment.subject} · {assignment.groupName} · {assignment.questionCount} вопр.</p><div className="progress-row"><strong>{assignment.submitted}</strong><span>работ отправлено</span></div></div><div className="deadline"><small>СРОК</small><strong>{formatDue(assignment.dueAt)}</strong></div><button className="share-button" onClick={() => onShare(assignment)}>Скопировать ссылку ↗</button></article>; }

function EmptyTasks({ onCreate }: { onCreate: () => void }) { return <div className="empty-inline"><span>＋</span><div><strong>Создайте первое задание</strong><p>После сохранения появится настоящая ссылка для учеников.</p></div><button onClick={onCreate}>Начать</button></div>; }
function Activity({ student, tone }: { student: Student; tone: string }) { const result = student.maxScore ? `${Math.round(student.score / student.maxScore * 100)}%` : "—"; return <div className="activity"><div className={`student ${tone}`}>{initials(student.name)}</div><div><strong>{student.name}</strong><p>{student.submissions} отправленных работ</p></div><span className="score good">{result}</span></div>; }

function Assignments({ assignments, onCreate, onShare }: { assignments: Assignment[]; onCreate: () => void; onShare: (assignment: Assignment) => void }) { return <div className="page-stack"><section className="stats-row"><Stat value={assignments.length} label="Активных заданий" /><Stat value={assignments.reduce((n, item) => n + item.submitted, 0)} label="Ответов получено" /><Stat value={assignments.reduce((n, item) => n + item.review, 0)} label="Нужна проверка" /></section><section className="section-block large"><div className="section-heading"><div><h3>Все задания</h3><p>У каждого задания своя публичная ссылка</p></div><button className="text-button" onClick={onCreate}>＋ Добавить</button></div>{assignments.length ? <div className="task-list">{assignments.map(item => <TaskCard key={item.id} assignment={item} onShare={onShare} />)}</div> : <EmptyTasks onCreate={onCreate} />}</section></div>; }
function Stat({ value, label }: { value: number; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Review({ items, onResolve }: { items: ReviewItem[]; onResolve: (id: string, decision: "correct" | "incorrect") => Promise<void> }) { if (!items.length) return <div className="empty-state"><div>✓</div><h2>Всё проверено</h2><p>Новые спорные ответы появятся здесь автоматически.</p></div>; return <div className="review-layout"><div className="review-list-panel"><div className="review-intro"><span>НУЖНО РЕШЕНИЕ</span><h2>{items.length} спорных {items.length === 1 ? "ответ" : "ответа"}</h2><p>Автоматическая оценка не выставляется до вашего решения.</p></div>{items.map((item, index) => <article className="review-answer" key={item.id}><div className="answer-meta"><div className="student coral">{initials(item.studentName)}</div><div><strong>{item.studentName}</strong><span>{item.assignmentTitle}</span></div><em>{item.confidence}% сходства</em></div><small>ВОПРОС {index + 1}</small><h3>{item.question}</h3><div className="answer-box"><label>Ответ ученика</label><p>{item.answerText}</p></div><div className="expected"><span>Эталон:</span> {item.correctAnswer}</div><div className="review-actions"><button className="secondary-danger" onClick={() => onResolve(item.id, "incorrect")}>Не засчитать</button><button className="primary" onClick={() => onResolve(item.id, "correct")}>✓ Засчитать ответ</button></div></article>)}</div><aside className="review-guide"><span>ПРАВИЛО ПРОВЕРКИ</span><h3>Контроль остаётся у вас</h3><ol><li><b>Точное</b>Засчитывается автоматически</li><li><b>Похожее</b>Попадает в эту очередь</li><li><b>Другое</b>Не засчитывается</li></ol><p>Все ручные решения сохраняются в общей базе.</p></aside></div>; }

function Students({ students, submissions }: { students: Student[]; submissions: number }) { return <div className="page-stack"><section className="stats-row"><Stat value={students.length} label="Учеников" /><Stat value={submissions} label="Всего ответов" /><Stat value={students.filter(item => Date.now() - item.lastSubmittedAt < 86400000).length} label="Активны сегодня" /></section><section className="section-block large"><div className="section-heading"><div><h3>Ученики</h3><p>Список формируется из отправленных работ</p></div></div>{students.length ? <div className="student-table"><div className="table-head"><span>УЧЕНИК</span><span>РАБОТ</span><span>СРЕДНИЙ РЕЗУЛЬТАТ</span></div>{students.map((item, index) => <div className="student-row" key={`${item.name}-${item.code ?? index}`}><div className={`student ${["purple", "coral", "blue", "mint"][index % 4]}`}>{initials(item.name)}</div><strong>{item.name}</strong><span>{item.submissions}</span><b>{item.maxScore ? `${Math.round(item.score / item.maxScore * 100)}%` : "—"}</b></div>)}</div> : <div className="empty-inline"><span>♙</span><div><strong>Пока нет учеников</strong><p>Они появятся здесь после отправки задания.</p></div></div>}</section></div>; }

type CreatePayload = { title: string; subject: string; groupName: string; dueAt: string | null; questions: Array<{ type: "test" | "text"; prompt: string; correctAnswer: string; options: string[]; acceptedAnswers: string[]; points: number }> };
function CreateTask({ onClose, onCreate }: { onClose: () => void; onCreate: (payload: CreatePayload) => Promise<void> }) {
  const [type, setType] = useState<"test" | "text">("test"); const [title, setTitle] = useState(""); const [subject, setSubject] = useState("Русский язык"); const [groupName, setGroupName] = useState("7А класс"); const [question, setQuestion] = useState(""); const [correct, setCorrect] = useState(""); const [options, setOptions] = useState(["", "", ""]); const [dueAt, setDueAt] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(""); const valid = title.trim() && question.trim() && correct.trim() && (type === "text" || options.every(Boolean));
  const submit = async (event: FormEvent) => { event.preventDefault(); if (!valid) return; setBusy(true); setMessage(""); try { await onCreate({ title, subject, groupName, dueAt: dueAt ? new Date(dueAt).toISOString() : null, questions: [{ type, prompt: question, correctAnswer: correct, options: type === "test" ? options : [], acceptedAnswers: [], points: 1 }] }); } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось создать задание"); setBusy(false); } };
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal create-modal" onMouseDown={event => event.stopPropagation()}><header><div><span className="modal-step">НОВОЕ ЗАДАНИЕ</span><h2>Что будем проверять?</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><form onSubmit={submit}><div className="type-choice"><button type="button" className={type === "test" ? "selected" : ""} onClick={() => setType("test")}><span>ABC</span><strong>Тест</strong><small>Один вариант ответа</small></button><button type="button" className={type === "text" ? "selected" : ""} onClick={() => setType("text")}><span>Aa</span><strong>Своими словами</strong><small>Короткий ответ</small></button></div><div className="form-grid"><label className="wide">Название задания<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Например, Причастный оборот" autoFocus /></label><label>Предмет<input value={subject} onChange={event => setSubject(event.target.value)} /></label><label>Класс<input value={groupName} onChange={event => setGroupName(event.target.value)} /></label><label className="wide">Срок выполнения<input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></label><label className="wide">Вопрос<textarea value={question} onChange={event => setQuestion(event.target.value)} placeholder="Введите вопрос для ученика" /></label>{type === "test" && <div className="wide options-editor"><label>Варианты ответа</label>{options.map((option, index) => <div key={index}><span>{String.fromCharCode(65 + index)}</span><input value={option} onChange={event => setOptions(options.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} placeholder={`Вариант ${index + 1}`} /></div>)}</div>}<label className="wide">{type === "test" ? "Правильный вариант (точно как выше)" : "Эталонный короткий ответ"}<input value={correct} onChange={event => setCorrect(event.target.value)} placeholder={type === "test" ? "Скопируйте правильный вариант" : "Например, x = 4"} /><small className="hint">Система не учитывает регистр, пробелы и знаки препинания.</small></label>{message && <div className="form-error wide">{message}</div>}</div><footer><button type="button" className="secondary" onClick={onClose}>Отмена</button><button className="primary" disabled={!valid || busy}>{busy ? "Создаём…" : "Создать и получить ссылку →"}</button></footer></form></section></div>;
}

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join("") || "У"; }
function formatDue(value: number | null) { if (!value) return "Без срока"; return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(value); }
