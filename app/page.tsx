"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { importPdfPair, type ImportedQuestion } from "@/lib/pdf-import";

type View = "overview" | "assignments" | "students";
type User = { id: string; email: string; name: string; role: "admin" | "teacher" };
type Assignment = { id: string; publicToken: string; title: string; subject: string; groupName: string; dueAt: number | null; status: string; createdAt: number; submitted: number; questionCount: number };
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
  const [students, setStudents] = useState<Student[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteUrl, setInviteUrl] = useState("");
  const [toast, setToast] = useState("");
  const [installEvent, setInstallEvent] = useState<Event | null>(null);

  const loadData = useCallback(async () => {
    const [taskData, studentData] = await Promise.all([
      api<{ assignments: Assignment[] }>("/api/assignments"), api<{ students: Student[] }>("/api/students"),
    ]);
    setAssignments(taskData.assignments); setStudents(studentData.students);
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
        <NavButton active={view === "students"} onClick={() => setView("students")} icon="✓" label="Результаты" />
      </nav>
      <div className="sidebar-bottom"><button className="install-link" onClick={installApp}><NavIcon>↓</NavIcon>Установить PWA</button><div className="profile"><div className="avatar">{initials(user.name)}</div><div><strong>{user.name}</strong><span>{user.email}</span></div><button onClick={logout} aria-label="Выйти">↪</button></div></div>
    </aside>
    <section className="workspace">
      <header className="topbar"><div><p className="eyebrow">РАБОЧЕЕ ПРОСТРАНСТВО</p><h1>{view === "overview" ? `Добрый день, ${user.name.split(" ")[0]}!` : view === "assignments" ? "Задания" : "Результаты"}</h1></div><div className="top-actions">{user.role === "admin" && <button className="invite-action" onClick={inviteTeacher}>＋ Преподаватель</button>}<button className="primary" onClick={() => setCreateOpen(true)}>＋ Новое задание</button></div></header>
      {view === "overview" && <Overview assignments={assignments} students={students} submissions={totalSubmissions} onCreate={() => setCreateOpen(true)} onResults={() => setView("students")} onShare={share} />}
      {view === "assignments" && <Assignments assignments={assignments} onCreate={() => setCreateOpen(true)} onShare={share} />}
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
  return <main className="auth-page"><section className="auth-story"><div className="brand auth-brand"><span className="brand-mark">п</span><span>Проверяй</span></div><div><span className="ai-pill">ДЛЯ ПРЕПОДАВАТЕЛЯ</span><h1>Домашние задания<br />без рутины</h1><p>Создавайте задания, делитесь одной ссылкой и просто отслеживайте готовые результаты.</p></div><div className="auth-proof"><strong>✓</strong><span>Все ответы проверяются автоматически<br /><small>Данные хранятся в общей защищённой базе</small></span></div></section><section className="auth-panel"><form onSubmit={submit}><span className="modal-step">{mode === "register" ? "ПЕРВЫЙ ЗАПУСК" : "СНОВА ЗДРАВСТВУЙТЕ"}</span><h2>{mode === "register" ? "Создайте аккаунт" : "Войдите в аккаунт"}</h2><p>{mode === "register" ? "Первый аккаунт станет владельцем приложения." : "Используйте данные преподавателя."}</p>{mode === "register" && <label>Имя<input value={name} onChange={event => setName(event.target.value)} placeholder="Светлана" autoComplete="name" /></label>}<label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="teacher@example.com" autoComplete="email" /></label><label>Пароль<input type="password" minLength={8} value={password} onChange={event => setPassword(event.target.value)} placeholder="Минимум 8 символов" autoComplete={mode === "register" ? "new-password" : "current-password"} /></label>{message && <div className="form-error">{message}</div>}<button className="primary auth-submit" disabled={busy}>{busy ? "Подождите…" : mode === "register" ? "Создать аккаунт →" : "Войти →"}</button><button type="button" className="auth-switch" onClick={() => { setMode(mode === "register" ? "login" : "register"); setMessage(""); }}>{mode === "register" ? "Аккаунт уже есть? Войти" : "Первый запуск? Создать владельца"}</button></form></section></main>;
}

function NavButton({ active, onClick, icon, label, badge }: { active: boolean; onClick: () => void; icon: string; label: string; badge?: number }) { return <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}><NavIcon>{icon}</NavIcon>{label}{badge ? <b>{badge}</b> : null}</button>; }

function Overview({ assignments, students, submissions, onCreate, onResults, onShare }: { assignments: Assignment[]; students: Student[]; submissions: number; onCreate: () => void; onResults: () => void; onShare: (assignment: Assignment) => void }) {
  return <div className="content-grid"><div className="main-column"><section className="hero-card"><div className="hero-copy"><span className="ai-pill">✦ АВТОМАТИЧЕСКАЯ ПРОВЕРКА</span><h2>Вы только следите<br />за результатами</h2><p>Система сразу проверяет каждый ответ, выставляет итог и сохраняет его в журнале.</p><button onClick={onCreate}>Создать задание <span>→</span></button></div><div className="hero-visual" aria-hidden="true"><div className="paper paper-back"><span /><span /><span /></div><div className="paper paper-front"><i>✓</i><b>{assignments.length || "0"}</b><small>активных заданий</small><span /><span /></div><div className="spark one">✦</div></div></section><TaskSection assignments={assignments.slice(0, 4)} onShare={onShare} onCreate={onCreate} /></div><aside className="right-column"><section className="review-card"><div className="review-top"><span>✓</span><div><strong>{submissions}</strong><small>работ проверено</small></div></div><p>Все полученные ответы уже оценены. Ручных решений не требуется.</p><button onClick={onResults}>Смотреть результаты <span>→</span></button></section><section className="activity-card"><div className="section-heading compact"><div><h3>Последние ученики</h3></div></div>{students.length ? students.slice(0, 3).map((student, index) => <Activity key={`${student.name}-${index}`} student={student} tone={["purple", "coral", "blue"][index]} />) : <p className="quiet-copy">Ученики появятся после первой отправленной работы.</p>}</section><section className="tip"><span>✦</span><div><strong>Для точной оценки</strong><p>Добавляйте допустимые варианты короткого ответа при создании задания.</p></div></section></aside></div>;
}

function TaskSection({ assignments, onShare, onCreate }: { assignments: Assignment[]; onShare: (assignment: Assignment) => void; onCreate: () => void }) { return <section className="section-block"><div className="section-heading"><div><h3>Активные задания</h3><p>Данные синхронизируются между всеми устройствами</p></div></div>{assignments.length ? <div className="task-list">{assignments.map(item => <TaskCard key={item.id} assignment={item} onShare={onShare} />)}</div> : <EmptyTasks onCreate={onCreate} />}</section>; }

function TaskCard({ assignment, onShare }: { assignment: Assignment; onShare: (assignment: Assignment) => void }) { return <article className="task-card"><div className="subject-icon lavender">{assignment.questionCount}</div><div className="task-info"><div className="task-title"><h4>{assignment.title}</h4><span className="status live">Автопроверка</span></div><p>{assignment.subject} · {assignment.groupName} · {assignment.questionCount} вопр.</p><div className="progress-row"><strong>{assignment.submitted}</strong><span>работ проверено</span></div></div><div className="deadline"><small>СРОК</small><strong>{formatDue(assignment.dueAt)}</strong></div><button className="share-button" onClick={() => onShare(assignment)}>Скопировать ссылку ↗</button></article>; }

function EmptyTasks({ onCreate }: { onCreate: () => void }) { return <div className="empty-inline"><span>＋</span><div><strong>Создайте первое задание</strong><p>После сохранения появится настоящая ссылка для учеников.</p></div><button onClick={onCreate}>Начать</button></div>; }
function Activity({ student, tone }: { student: Student; tone: string }) { const result = student.maxScore ? `${Math.round(student.score / student.maxScore * 100)}%` : "—"; return <div className="activity"><div className={`student ${tone}`}>{initials(student.name)}</div><div><strong>{student.name}</strong><p>{student.submissions} отправленных работ</p></div><span className="score good">{result}</span></div>; }

function Assignments({ assignments, onCreate, onShare }: { assignments: Assignment[]; onCreate: () => void; onShare: (assignment: Assignment) => void }) { const checked = assignments.reduce((n, item) => n + item.submitted, 0); return <div className="page-stack"><section className="stats-row"><Stat value={assignments.length} label="Активных заданий" /><Stat value={checked} label="Ответов получено" /><Stat value={checked} label="Проверено автоматически" /></section><section className="section-block large"><div className="section-heading"><div><h3>Все задания</h3><p>У каждого задания своя публичная ссылка</p></div><button className="text-button" onClick={onCreate}>＋ Добавить</button></div>{assignments.length ? <div className="task-list">{assignments.map(item => <TaskCard key={item.id} assignment={item} onShare={onShare} />)}</div> : <EmptyTasks onCreate={onCreate} />}</section></div>; }
function Stat({ value, label }: { value: number; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Students({ students, submissions }: { students: Student[]; submissions: number }) { return <div className="page-stack"><section className="stats-row"><Stat value={students.length} label="Учеников" /><Stat value={submissions} label="Всего ответов" /><Stat value={students.filter(item => Date.now() - item.lastSubmittedAt < 86400000).length} label="Активны сегодня" /></section><section className="section-block large"><div className="section-heading"><div><h3>Ученики</h3><p>Список формируется из отправленных работ</p></div></div>{students.length ? <div className="student-table"><div className="table-head"><span>УЧЕНИК</span><span>РАБОТ</span><span>СРЕДНИЙ РЕЗУЛЬТАТ</span></div>{students.map((item, index) => <div className="student-row" key={`${item.name}-${item.code ?? index}`}><div className={`student ${["purple", "coral", "blue", "mint"][index % 4]}`}>{initials(item.name)}</div><strong>{item.name}</strong><span>{item.submissions}</span><b>{item.maxScore ? `${Math.round(item.score / item.maxScore * 100)}%` : "—"}</b></div>)}</div> : <div className="empty-inline"><span>♙</span><div><strong>Пока нет учеников</strong><p>Они появятся здесь после отправки задания.</p></div></div>}</section></div>; }

type CreatePayload = { title: string; subject: string; groupName: string; dueAt: string | null; questions: ImportedQuestion[] };
function CreateTask({ onClose, onCreate }: { onClose: () => void; onCreate: (payload: CreatePayload) => Promise<void> }) {
  const [method, setMethod] = useState<"pdf" | "manual">("pdf");
  const [type, setType] = useState<"test" | "text">("test");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("Английский язык");
  const [groupName, setGroupName] = useState("ЦТ");
  const [question, setQuestion] = useState("");
  const [correct, setCorrect] = useState("");
  const [accepted, setAccepted] = useState("");
  const [options, setOptions] = useState(["", "", ""]);
  const [dueAt, setDueAt] = useState("");
  const [practiceFile, setPracticeFile] = useState<File | null>(null);
  const [keysFile, setKeysFile] = useState<File | null>(null);
  const [imported, setImported] = useState<ImportedQuestion[]>([]);
  const [importSummary, setImportSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [message, setMessage] = useState("");
  const manualValid = question.trim() && correct.trim() && (type === "text" || options.every(Boolean));
  const valid = Boolean(title.trim() && subject.trim() && groupName.trim() && (method === "pdf" ? imported.length : manualValid));

  const choosePractice = (file: File | null) => { setPracticeFile(file); setImported([]); setImportSummary(""); setMessage(""); };
  const chooseKeys = (file: File | null) => { setKeysFile(file); setImported([]); setImportSummary(""); setMessage(""); };
  const recognize = async () => {
    if (!practiceFile || !keysFile) return;
    setImportBusy(true); setMessage(""); setImported([]); setImportSummary("");
    try {
      const result = await importPdfPair(practiceFile, keysFile);
      setImported(result.questions);
      setImportSummary(`${result.format}: ${result.summary}`);
      if (!title.trim()) setTitle(result.title);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось распознать PDF"); }
    finally { setImportBusy(false); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (!valid) return; setBusy(true); setMessage("");
    const questions: ImportedQuestion[] = method === "pdf" ? imported : [{
      type,
      prompt: question,
      correctAnswer: correct,
      options: type === "test" ? options : [],
      acceptedAnswers: type === "text" ? accepted.split(/[;\n]+/).map(value => value.trim()).filter(Boolean) : [],
      points: 1,
    }];
    try { await onCreate({ title, subject, groupName, dueAt: dueAt ? new Date(dueAt).toISOString() : null, questions }); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось создать задание"); setBusy(false); }
  };

  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal create-modal import-modal" onMouseDown={event => event.stopPropagation()}><header><div><span className="modal-step">НОВОЕ ЗАДАНИЕ</span><h2>{method === "pdf" ? "Загрузите задание и ключи" : "Что будем проверять?"}</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><form onSubmit={submit}>
    <div className="creation-method" role="tablist" aria-label="Способ создания"><button type="button" role="tab" aria-selected={method === "pdf"} className={method === "pdf" ? "selected" : ""} onClick={() => { setMethod("pdf"); setMessage(""); }}>Из двух PDF</button><button type="button" role="tab" aria-selected={method === "manual"} className={method === "manual" ? "selected" : ""} onClick={() => { setMethod("manual"); setMessage(""); }}>Вручную</button></div>
    {method === "manual" && <div className="type-choice"><button type="button" className={type === "test" ? "selected" : ""} onClick={() => setType("test")}><span>ABC</span><strong>Тест</strong><small>Один вариант ответа</small></button><button type="button" className={type === "text" ? "selected" : ""} onClick={() => setType("text")}><span>Aa</span><strong>Своими словами</strong><small>Автоматическая оценка</small></button></div>}
    <div className="form-grid">
      <label className="wide">Название задания<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Например, Questions Practice" autoFocus /></label><label>Предмет<input value={subject} onChange={event => setSubject(event.target.value)} /></label><label>Класс<input value={groupName} onChange={event => setGroupName(event.target.value)} /></label><label className="wide">Срок выполнения<input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></label>
      {method === "pdf" ? <>
        <div className="wide pdf-pair"><PdfPicker label="1. Задание для учеников" hint="REVISION или PRACTICE" file={practiceFile} onChange={choosePractice} /><PdfPicker label="2. Файл с ответами" hint="KEYS" file={keysFile} onChange={chooseKeys} /></div>
        <div className="wide import-actions"><button type="button" className="recognize-button" disabled={!practiceFile || !keysFile || importBusy} onClick={recognize}>{importBusy ? "Распознаём страницы…" : imported.length ? "Распознать заново" : "Распознать вопросы"}</button><span>PDF обрабатываются на вашем устройстве и не сохраняются.</span></div>
        {imported.length > 0 && <div className="wide import-preview"><div className="import-success"><span>✓</span><div><strong>{imported.length} вопросов готовы</strong><small>{importSummary}</small></div></div><div className="preview-list">{imported.slice(0, 6).map((item, index) => <div key={index}><b>{index + 1}</b><p>{item.prompt}</p><span>{item.type === "test" ? `${item.options.length} вариантов` : "Короткий ответ"}</span><em>Ответ: {item.correctAnswer}</em></div>)}</div>{imported.length > 6 && <p className="preview-more">И ещё {imported.length - 6} вопросов. Все они будут опубликованы в этом порядке.</p>}</div>}
      </> : <>
        <label className="wide">Вопрос<textarea value={question} onChange={event => setQuestion(event.target.value)} placeholder="Введите вопрос для ученика" /></label>{type === "test" && <div className="wide options-editor"><label>Варианты ответа</label>{options.map((option, index) => <div key={index}><span>{String.fromCharCode(65 + index)}</span><input value={option} onChange={event => setOptions(options.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} placeholder={`Вариант ${index + 1}`} /></div>)}</div>}<label className="wide">{type === "test" ? "Правильный вариант (точно как выше)" : "Эталонный короткий ответ"}<input value={correct} onChange={event => setCorrect(event.target.value)} placeholder={type === "test" ? "Скопируйте правильный вариант" : "Например, x = 4"} /><small className="hint">Система не учитывает регистр, пробелы и знаки препинания.</small></label>{type === "text" && <label className="wide">Допустимые варианты ответа <small className="hint">Необязательно. Каждый вариант - с новой строки или через точку с запятой.</small><textarea value={accepted} onChange={event => setAccepted(event.target.value)} placeholder={"Например:\nx равен 4\nответ: 4"} /></label>}
      </>}
      {message && <div className="form-error wide">{message}</div>}
    </div><footer><button type="button" className="secondary" onClick={onClose}>Отмена</button><button className="primary" disabled={!valid || busy}>{busy ? "Создаём…" : method === "pdf" ? `Создать ${imported.length || ""} вопросов и получить ссылку →` : "Создать и получить ссылку →"}</button></footer>
  </form></section></div>;
}

function PdfPicker({ label, hint, file, onChange }: { label: string; hint: string; file: File | null; onChange: (file: File | null) => void }) {
  return <label className={`pdf-picker ${file ? "has-file" : ""}`}><input type="file" accept="application/pdf,.pdf" onChange={event => onChange(event.target.files?.[0] ?? null)} /><span className="pdf-icon">PDF</span><strong>{file?.name ?? label}</strong><small>{file ? `${Math.max(1, Math.round(file.size / 1024))} КБ` : hint}</small><em>{file ? "Заменить" : "Выбрать файл"}</em></label>;
}

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join("") || "У"; }
function formatDue(value: number | null) { if (!value) return "Без срока"; return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(value); }
