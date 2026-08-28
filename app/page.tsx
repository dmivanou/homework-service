"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { normalizeTestOption } from "@/lib/grading";
import { importPdfPair, type ImportedQuestion } from "@/lib/pdf-import";
import { MAX_MATERIAL_FILES, MAX_MATERIAL_SIZE, type MaterialInfo } from "@/lib/materials";
import { pointsLabel } from "@/lib/questions";
import { attemptsLabel, scorePercent } from "@/lib/students";

type View = "overview" | "assignments" | "students";
type User = { id: string; email: string; name: string; role: "admin" | "teacher" };
type Assignment = { id: string; publicToken: string; title: string; subject: string; groupName: string; dueAt: number | null; maxAttempts: number | null; status: string; createdAt: number; submitted: number; questionCount: number; ownerName: string; ownerEmail: string };
type AssignmentQuestion = { id: string; sortOrder: number; type: "test" | "text"; prompt: string; correctAnswer: string; options: string[]; acceptedAnswers: string[]; points: number };
type AssignmentDetail = Omit<Assignment, "submitted" | "questionCount"> & { instructionsText: string; materials: MaterialInfo[]; questions: AssignmentQuestion[] };
type SubmissionAnswer = { id: string; questionId: string; sortOrder: number; prompt: string; correctAnswer: string; answerText: string; score: number; points: number; confidence: number; status: "correct" | "incorrect" | "review"; feedback: string };
type AssignmentSubmission = { id: string; studentName: string; studentCode: string | null; score: number; maxScore: number; status: "graded" | "review"; submittedAt: number; attemptNumber: number; answers: SubmissionAnswer[] };
type Student = { key: string; name: string; code: string | null; attempts: number; assignmentsCompleted: number; score: number; maxScore: number; lastSubmittedAt: number };
type StudentHistory = { submissionId: string; assignmentId: string; title: string; subject: string; groupName: string; ownerName: string; score: number; maxScore: number; percent: number; status: "graded" | "review"; submittedAt: number; attemptNumber: number; maxAttempts: number | null };
type StudentDetail = { student: Student & { averagePercent: number }; trend: Array<{ submissionId: string; assignmentId: string; title: string; submittedAt: number; percent: number }>; history: StudentHistory[] };

class ConnectionError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "ConnectionError";
  }
}

function connectionErrorMessage() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "Нет подключения к интернету. Проверьте сеть и повторите вход.";
  }
  return "Не удалось связаться с сервером. Подождите несколько секунд и повторите вход.";
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch (error) {
    throw new ConnectionError(connectionErrorMessage(), error);
  }
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос");
  return data;
}

async function uploadMaterial(assignmentId: string, file: File) {
  const form = new FormData(); form.set("file", file);
  const response = await fetch(`/api/assignments/${encodeURIComponent(assignmentId)}/materials`, { method: "POST", body: form });
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `Не удалось загрузить ${file.name}`);
}

const NavIcon = ({ children }: { children: React.ReactNode }) => <span className="nav-icon" aria-hidden="true">{children}</span>;

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [view, setView] = useState<View>("overview");
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [closeCandidate, setCloseCandidate] = useState<Assignment | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<Assignment | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [detailAssignment, setDetailAssignment] = useState<AssignmentDetail | null>(null);
  const [detailSubmissions, setDetailSubmissions] = useState<AssignmentSubmission[]>([]);
  const [focusedSubmissionId, setFocusedSubmissionId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [studentCandidate, setStudentCandidate] = useState<Student | null>(null);
  const [studentDeleteCandidate, setStudentDeleteCandidate] = useState<Student | null>(null);
  const [studentDeleteBusy, setStudentDeleteBusy] = useState(false);
  const [studentDetail, setStudentDetail] = useState<StudentDetail | null>(null);
  const [studentDetailLoading, setStudentDetailLoading] = useState(false);
  const [studentDetailError, setStudentDetailError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    const hadServiceWorker = "serviceWorker" in navigator && Boolean(navigator.serviceWorker.controller);
    let reloadingForUpdate = false;
    const onControllerChange = () => {
      if (!hadServiceWorker || reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
      navigator.serviceWorker.register("/sw.js?v=24", { updateViaCache: "none" }).then(registration => registration.update()).catch(() => undefined);
    }
    api<{ user: User }>("/api/auth/me").then(data => { setUser(data.user); return loadData(); }).catch(() => undefined).finally(() => setAuthLoading(false));
    const onInstall = (event: Event) => { event.preventDefault(); setInstallEvent(event); };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => { window.removeEventListener("beforeinstallprompt", onInstall); if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange); };
  }, [loadData]);

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 2800); return () => window.clearTimeout(timer); }, [toast]);
  useEffect(() => {
    const modalOpen = createOpen || Boolean(inviteUrl) || Boolean(detailAssignment) || Boolean(studentCandidate) || Boolean(studentDeleteCandidate) || settingsOpen || Boolean(closeCandidate) || Boolean(deleteCandidate);
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [closeCandidate, createOpen, deleteCandidate, detailAssignment, inviteUrl, settingsOpen, studentCandidate, studentDeleteCandidate]);

  if (authLoading) return <LoadingScreen />;
  if (!user) return <AuthScreen onAuthenticated={(next) => { setUser(next); loadData().catch(error => setToast(error.message)); }} />;

  const installApp = async () => { if (installEvent) { await (installEvent as Event & { prompt: () => Promise<void> }).prompt(); setInstallEvent(null); } else setToast("Откройте меню браузера и выберите «Установить приложение»"); };
  const share = async (assignment: Pick<Assignment, "publicToken">) => {
    const url = `${window.location.origin}/task/${assignment.publicToken}`;
    try { await navigator.clipboard.writeText(url); setToast("Ссылка для учеников скопирована"); } catch { window.open(url, "_blank", "noopener,noreferrer"); }
  };
  const openAssignmentById = async (assignmentId: string, submissionId: string | null = null) => {
    setDetailLoading(true);
    setDetailSubmissions([]);
    setFocusedSubmissionId(submissionId);
    try {
      const [detailData, submissionData] = await Promise.all([
        api<{ assignment: AssignmentDetail }>(`/api/assignments/${assignmentId}`),
        api<{ submissions: AssignmentSubmission[] }>(`/api/assignments/${assignmentId}/submissions`),
      ]);
      setDetailAssignment(detailData.assignment);
      setDetailSubmissions(submissionData.submissions);
      if (submissionId && !submissionData.submissions.some(item => item.id === submissionId)) {
        setFocusedSubmissionId(null);
        setToast("Попытка ученика больше не найдена, открыто само задание");
      }
      return true;
    } catch (error) {
      setFocusedSubmissionId(null);
      setToast(error instanceof Error ? error.message : "Не удалось открыть задание");
      return false;
    } finally {
      setDetailLoading(false);
    }
  };
  const openAssignment = (assignment: Assignment) => openAssignmentById(assignment.id);
  const openStudentProfile = async (student: Student) => {
    setStudentCandidate(student);
    setStudentDetail(null);
    setStudentDetailError("");
    setStudentDetailLoading(true);
    try {
      const data = await api<StudentDetail>(`/api/students/detail?key=${encodeURIComponent(student.key)}`);
      setStudentDetail(data);
    } catch (error) {
      setStudentDetailError(error instanceof Error ? error.message : "Не удалось открыть карточку ученика");
    } finally {
      setStudentDetailLoading(false);
    }
  };
  const openStudentAttempt = async (attempt: StudentHistory) => {
    const opened = await openAssignmentById(attempt.assignmentId, attempt.submissionId);
    if (!opened) return;
    setStudentCandidate(null);
    setStudentDetail(null);
    setStudentDetailError("");
  };
  const updateAssignmentAttempts = async (assignment: AssignmentDetail, maxAttempts: number | null) => {
    try {
      await api(`/api/assignments/${assignment.id}`, { method: "PATCH", body: JSON.stringify({ maxAttempts }) });
      setAssignments(items => items.map(item => item.id === assignment.id ? { ...item, maxAttempts } : item));
      setDetailAssignment(current => current?.id === assignment.id ? { ...current, maxAttempts } : current);
      setToast(`Лимит попыток: ${attemptsLabel(maxAttempts).toLocaleLowerCase("ru-RU")}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Не удалось изменить число попыток");
      throw error;
    }
  };
  const logout = async () => { await api("/api/auth/logout", { method: "POST", body: "{}" }); setUser(null); };
  const updateAssignmentStatus = async (assignment: Assignment) => {
    const status = assignment.status === "active" ? "closed" : "active";
    try {
      await api(`/api/assignments/${assignment.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      setAssignments(items => items.map(item => item.id === assignment.id ? { ...item, status } : item));
      setToast(status === "closed" ? "Задание закрыто — ответы больше не принимаются" : "Задание снова открыто");
      return true;
    } catch (error) { setToast(error instanceof Error ? error.message : "Не удалось изменить задание"); return false; }
  };
  const requestAssignmentStatus = (assignment: Assignment) => {
    if (assignment.status === "active") setCloseCandidate(assignment);
    else void updateAssignmentStatus(assignment);
  };
  const closeAssignment = async () => {
    if (!closeCandidate) return;
    setStatusBusy(true);
    const changed = await updateAssignmentStatus(closeCandidate);
    setStatusBusy(false);
    if (changed) setCloseCandidate(null);
  };
  const deleteAssignment = async () => {
    if (!deleteCandidate) return;
    setDeleteBusy(true);
    try {
      await api(`/api/assignments/${deleteCandidate.id}`, { method: "DELETE", body: "{}" });
      await loadData();
      setDeleteCandidate(null);
      setToast("Задание и связанные результаты удалены");
    } catch (error) { setToast(error instanceof Error ? error.message : "Не удалось удалить задание"); }
    finally { setDeleteBusy(false); }
  };
  const requestStudentDelete = (student: Student) => {
    setStudentCandidate(null);
    setStudentDetail(null);
    setStudentDetailError("");
    setStudentDeleteCandidate(student);
  };
  const deleteStudent = async () => {
    if (!studentDeleteCandidate) return;
    setStudentDeleteBusy(true);
    try {
      await api(`/api/students/detail?key=${encodeURIComponent(studentDeleteCandidate.key)}`, { method: "DELETE", body: "{}" });
      await loadData();
      setStudentDeleteCandidate(null);
      setToast("Ученик и все его результаты удалены");
    } catch (error) { setToast(error instanceof Error ? error.message : "Не удалось удалить ученика"); }
    finally { setStudentDeleteBusy(false); }
  };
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
  const activeAssignments = assignments.filter(item => item.status === "active");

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
      <header className="topbar"><div><p className="eyebrow">РАБОЧЕЕ ПРОСТРАНСТВО</p><h1>{view === "overview" ? `Добрый день, ${user.name.split(" ")[0]}!` : view === "assignments" ? "Задания" : "Результаты"}</h1></div><div className="top-actions"><button className="settings-action" aria-label="Настройки аккаунта" title="Настройки аккаунта" onClick={() => setSettingsOpen(true)}>⚙</button>{user.role === "admin" && <button className="invite-action" aria-label="Добавить преподавателя" onClick={inviteTeacher}>＋ Преподаватель</button>}<button className="primary" aria-label="Новое задание" onClick={() => setCreateOpen(true)}>＋ Новое задание</button></div></header>
      {view === "overview" && <Overview assignments={activeAssignments} students={students} submissions={totalSubmissions} onCreate={() => setCreateOpen(true)} onResults={() => setView("students")} onOpen={openAssignment} onShare={share} onStatus={requestAssignmentStatus} onDelete={setDeleteCandidate} />}
      {view === "assignments" && <Assignments assignments={assignments} onCreate={() => setCreateOpen(true)} onOpen={openAssignment} onShare={share} onStatus={requestAssignmentStatus} onDelete={setDeleteCandidate} />}
      {view === "students" && <Students students={students} submissions={totalSubmissions} onOpen={openStudentProfile} />}
    </section>
    {createOpen && <CreateTask onClose={() => setCreateOpen(false)} onCreate={async payload => { const { materialFiles, ...assignmentPayload } = payload; const data = await api<{ assignment: Assignment }>("/api/assignments", { method: "POST", body: JSON.stringify(assignmentPayload) }); try { for (const file of materialFiles) await uploadMaterial(data.assignment.id, file); } catch (error) { await api(`/api/assignments/${data.assignment.id}`, { method: "DELETE", body: "{}" }).catch(() => undefined); throw error; } setAssignments(items => [data.assignment, ...items]); setCreateOpen(false); setView("assignments"); setToast("Задание создано — ссылка готова"); }} />}
    {inviteUrl && <InviteModal url={inviteUrl} onClose={() => setInviteUrl("")} onCopy={async () => { await navigator.clipboard.writeText(inviteUrl); setToast("Ссылка скопирована"); }} />}
    {detailAssignment && <AssignmentDetailModal assignment={detailAssignment} submissions={detailSubmissions} focusedSubmissionId={focusedSubmissionId} onClose={() => { setDetailAssignment(null); setFocusedSubmissionId(null); }} onShare={() => share(detailAssignment)} onAttemptsChange={maxAttempts => updateAssignmentAttempts(detailAssignment, maxAttempts)} />}
    {studentCandidate && <StudentDetailModal student={studentCandidate} detail={studentDetail} loading={studentDetailLoading} error={studentDetailError} onOpenAttempt={attempt => { void openStudentAttempt(attempt); }} onDelete={() => requestStudentDelete(studentDetail?.student ?? studentCandidate)} onClose={() => { setStudentCandidate(null); setStudentDetail(null); setStudentDetailError(""); }} />}
    {detailLoading && <div className="detail-loading" role="status"><span className="brand-mark">п</span><strong>Открываем задание…</strong></div>}
    {settingsOpen && <AccountSettingsModal user={user} onClose={() => setSettingsOpen(false)} onToast={setToast} />}
    {closeCandidate && <CloseAssignmentModal assignment={closeCandidate} busy={statusBusy} onClose={() => !statusBusy && setCloseCandidate(null)} onConfirm={closeAssignment} />}
    {deleteCandidate && <DeleteAssignmentModal assignment={deleteCandidate} busy={deleteBusy} onClose={() => !deleteBusy && setDeleteCandidate(null)} onDelete={deleteAssignment} />}
    {studentDeleteCandidate && <DeleteStudentModal student={studentDeleteCandidate} busy={studentDeleteBusy} onClose={() => !studentDeleteBusy && setStudentDeleteCandidate(null)} onDelete={deleteStudent} />}
    {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
  </main>;
}

function LoadingScreen() { return <main className="loading-page"><span className="brand-mark">п</span><p>Загружаем рабочее пространство…</p></main>; }

function InviteModal({ url, onClose, onCopy }: { url: string; onClose: () => void; onCopy: () => Promise<void> }) {
  return <div className="modal-backdrop"><section className="modal invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title"><header><div><span className="modal-step">ОДНОРАЗОВОЕ ПРИГЛАШЕНИЕ</span><h2 id="invite-title">Новый преподаватель</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><div className="invite-content"><p>Отправьте эту ссылку Свете. Она сама укажет имя, email и пароль. Приглашение действует 7 дней и только один раз.</p><input value={url} readOnly aria-label="Ссылка-приглашение" /><button className="primary" onClick={onCopy}>Скопировать ссылку</button></div></section></div>;
}

function AccountSettingsModal({ user, onClose, onToast }: { user: User; onClose: () => void; onToast: (message: string) => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetUrl, setResetUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmation) { setMessage("Новые пароли не совпадают"); return; }
    setBusy(true); setMessage("");
    try {
      await api("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
      setCurrentPassword(""); setNewPassword(""); setConfirmation("");
      onToast("Пароль изменён, остальные сеансы завершены");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось изменить пароль"); }
    finally { setBusy(false); }
  };

  const createResetLink = async () => {
    setBusy(true); setMessage(""); setResetUrl("");
    try {
      const data = await api<{ reset: { token: string } }>("/api/password-resets", { method: "POST", body: JSON.stringify({ email: resetEmail }) });
      const url = `${window.location.origin}/reset/${data.reset.token}`;
      setResetUrl(url);
      await navigator.clipboard.writeText(url).catch(() => undefined);
      onToast("Ссылка восстановления создана и скопирована");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось создать ссылку"); }
    finally { setBusy(false); }
  };

  return <div className="modal-backdrop"><section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title"><header><div><span className="modal-step">АККАУНТ</span><h2 id="settings-title">Настройки доступа</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><div className="settings-content"><div className="settings-profile"><span className="avatar">{initials(user.name)}</span><div><strong>{user.name}</strong><small>{user.email}</small></div><em>{user.role === "admin" ? "Администратор" : "Преподаватель"}</em></div><form className="password-form" onSubmit={changePassword}><div><span>СМЕНА ПАРОЛЯ</span><p>После изменения все другие устройства выйдут из аккаунта.</p></div><label>Текущий пароль<input type="password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label><div className="password-grid"><label>Новый пароль<input type="password" minLength={8} value={newPassword} onChange={event => setNewPassword(event.target.value)} autoComplete="new-password" required /></label><label>Повторите пароль<input type="password" minLength={8} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" required /></label></div><button className="primary" disabled={busy}>Изменить пароль</button></form>{user.role === "admin" && <section className="admin-reset"><div><span>ВОССТАНОВЛЕНИЕ ДОСТУПА</span><p>Создайте одноразовую ссылку для преподавателя. Она действует 30 минут.</p></div><div className="reset-row"><input type="email" value={resetEmail} onChange={event => setResetEmail(event.target.value)} placeholder="teacher@example.com" aria-label="Email преподавателя" /><button type="button" onClick={createResetLink} disabled={busy || !resetEmail}>Создать ссылку</button></div>{resetUrl && <div className="reset-link"><input value={resetUrl} readOnly aria-label="Ссылка восстановления" /><button type="button" onClick={async () => { await navigator.clipboard.writeText(resetUrl); onToast("Ссылка скопирована"); }}>Копировать</button></div>}</section>}{message && <div className="form-error">{message}</div>}</div></section></div>;
}

function csvCell(value: string | number) { return `"${String(value).replace(/"/g, '""')}"`; }
function exportSubmissions(assignment: AssignmentDetail, submissions: AssignmentSubmission[]) {
  const headers = ["Ученик", "Код", "Попытка", "Отправлено", "Балл", "Максимум", "Процент", "№ вопроса", "Вопрос", "Ответ ученика", "Правильный ответ", "Статус", "Баллы за вопрос"];
  const rows = submissions.flatMap(submission => submission.answers.map((answer, index) => [
    submission.studentName,
    submission.studentCode ?? "",
    submission.attemptNumber,
    new Date(submission.submittedAt).toLocaleString("ru-RU"),
    submission.score,
    submission.maxScore,
    submission.maxScore ? Math.round(submission.score / submission.maxScore * 100) : 0,
    index + 1,
    answer.prompt,
    answer.answerText,
    answer.correctAnswer,
    answer.status === "correct" ? "Верно" : answer.status === "incorrect" ? "Ошибка" : "Требует проверки",
    `${answer.score}/${answer.points}`,
  ]));
  const content = `\uFEFF${[headers, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${assignment.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "results"}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function AssignmentDetailModal({ assignment, submissions, focusedSubmissionId, onClose, onShare, onAttemptsChange }: { assignment: AssignmentDetail; submissions: AssignmentSubmission[]; focusedSubmissionId: string | null; onClose: () => void; onShare: () => void; onAttemptsChange: (maxAttempts: number | null) => Promise<void> }) {
  const [tab, setTab] = useState<"questions" | "submissions">(focusedSubmissionId ? "submissions" : "questions");
  const [openSubmission, setOpenSubmission] = useState<string | null>(focusedSubmissionId);
  const [attemptBusy, setAttemptBusy] = useState(false);
  useEffect(() => {
    if (!focusedSubmissionId || !submissions.some(item => item.id === focusedSubmissionId)) return;
    const frame = window.requestAnimationFrame(() => {
      const card = document.getElementById(`submission-${focusedSubmissionId}`);
      card?.scrollIntoView({ behavior: "smooth", block: "start" });
      card?.querySelector<HTMLButtonElement>(".submission-summary")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusedSubmissionId, submissions]);
  return <div className="modal-backdrop"><section className="modal assignment-detail-modal" role="dialog" aria-modal="true" aria-labelledby="assignment-detail-title"><header><div><span className="modal-step">СОДЕРЖИМОЕ ЗАДАНИЯ</span><h2 id="assignment-detail-title">{assignment.title}</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><div className="assignment-detail-content">
    <div className="assignment-owner">Создал(а): <strong>{assignment.ownerName}</strong> <span>{assignment.ownerEmail}</span></div>
    <div className="assignment-detail-summary"><div><small>ПРЕДМЕТ</small><strong>{assignment.subject}</strong></div><div><small>КЛАСС</small><strong>{assignment.groupName}</strong></div><div><small>ВОПРОСОВ</small><strong>{assignment.questions.length}</strong></div><div><small>СРОК</small><strong>{formatDue(assignment.dueAt)}</strong></div></div>
    <div className="attempt-policy-editor"><span><strong>Попытки и пересдачи</strong><small>При лимите ученику обязательно потребуется постоянный код.</small></span><select aria-label="Количество попыток" value={assignment.maxAttempts ?? ""} disabled={attemptBusy} onChange={async event => { const value = event.target.value ? Number(event.target.value) : null; setAttemptBusy(true); try { await onAttemptsChange(value); } catch { /* Сообщение показывает родительский экран. */ } finally { setAttemptBusy(false); } }}><option value="">Без ограничений</option><option value="1">1 попытка</option><option value="2">2 попытки</option><option value="3">3 попытки</option></select></div>
    <div className="assignment-detail-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === "questions"} className={tab === "questions" ? "selected" : ""} onClick={() => setTab("questions")}>Вопросы и ключи <b>{assignment.questions.length}</b></button><button type="button" role="tab" aria-selected={tab === "submissions"} className={tab === "submissions" ? "selected" : ""} onClick={() => setTab("submissions")}>Работы учеников <b>{submissions.length}</b></button></div>
    {tab === "questions" ? <>{(assignment.instructionsText || assignment.materials.length > 0) && <section className="assignment-materials"><span>ПАМЯТКА ПЕРЕД ТЕСТОМ</span>{assignment.instructionsText && <p>{assignment.instructionsText}</p>}{assignment.materials.length > 0 && <div>{assignment.materials.map(material => <a href={material.url} target="_blank" rel="noreferrer" key={material.id}><b>{material.kind === "pdf" ? "PDF" : "IMG"}</b><span>{material.filename}<small>{formatBytes(material.size)}</small></span><em>Открыть ↗</em></a>)}</div>}</section>}<div className="assignment-detail-note"><span>i</span><p>Показано распознанное содержимое задания. PDF с вопросами и ключами обрабатываются локально; сохраняются только отдельно прикреплённые памятки.</p></div><AssignmentQuestionPages questions={assignment.questions} /></> : submissions.length ? <div className="submission-list">{submissions.map(submission => <SubmissionResultCard key={submission.id} submission={submission} expanded={openSubmission === submission.id} onToggle={() => setOpenSubmission(openSubmission === submission.id ? null : submission.id)} />)}</div> : <div className="empty-inline"><span>♙</span><div><strong>Работ пока нет</strong><p>Ответы учеников появятся здесь сразу после отправки.</p></div></div>}
  </div><footer><button className="secondary" onClick={onClose}>Закрыть</button>{submissions.length > 0 && <button className="export-button" onClick={() => exportSubmissions(assignment, submissions)}>Скачать CSV</button>}<button className="primary" onClick={onShare}>Скопировать ссылку</button></footer></section></div>;
}

const DETAIL_PAGE_SIZE = 10;

function ContentPager({ label, page, pages, start, end, total, onChange }: { label: string; page: number; pages: number; start: number; end: number; total: number; onChange: (page: number) => void }) {
  return <div className="content-pager"><span>{label} {start + 1}–{end} из {total}</span><div><button type="button" onClick={() => onChange(page - 1)} disabled={page === 0} aria-label="Предыдущая страница">←</button><b>{page + 1}/{pages}</b><button type="button" onClick={() => onChange(page + 1)} disabled={page === pages - 1} aria-label="Следующая страница">→</button></div></div>;
}

function AssignmentQuestionPages({ questions }: { questions: AssignmentQuestion[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(questions.length / DETAIL_PAGE_SIZE));
  const start = page * DETAIL_PAGE_SIZE;
  const visibleQuestions = questions.slice(start, start + DETAIL_PAGE_SIZE);
  const changePage = (nextPage: number) => {
    setPage(Math.max(0, Math.min(nextPage, pages - 1)));
    window.requestAnimationFrame(() => document.querySelector(".assignment-question-pages")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const pager = <ContentPager label="Вопросы" page={page} pages={pages} start={start} end={Math.min(start + DETAIL_PAGE_SIZE, questions.length)} total={questions.length} onChange={changePage} />;
  return <section className="assignment-question-pages">{pages > 1 && pager}<div className="assignment-question-list">{visibleQuestions.map((question, index) => <article className="assignment-question-card" key={question.id}><div className="assignment-question-heading"><span>{start + index + 1}</span><div><small>{question.type === "test" ? "ВЫБОР ОТВЕТА" : "КОРОТКИЙ ОТВЕТ"}</small><b>{question.points} {pointsLabel(question.points)}</b></div></div><h3>{question.prompt}</h3>{question.type === "test" ? <div className="assignment-options">{question.options.map((option, optionIndex) => { const correct = option === question.correctAnswer; return <div className={correct ? "correct" : ""} key={`${question.id}-${optionIndex}`}><span>{String.fromCharCode(65 + optionIndex)}</span><p>{option}</p>{correct && <b>✓ Правильный</b>}</div>; })}</div> : <div className="assignment-answer"><small>ПРАВИЛЬНЫЙ ОТВЕТ</small><strong>{question.correctAnswer}</strong>{question.acceptedAnswers.length > 0 && <p><span>Также принимаются:</span> {question.acceptedAnswers.join("; ")}</p>}</div>}</article>)}</div>{pages > 1 && pager}</section>;
}

function SubmissionResultCard({ submission, expanded, onToggle }: { submission: AssignmentSubmission; expanded: boolean; onToggle: () => void }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(submission.answers.length / DETAIL_PAGE_SIZE));
  const start = page * DETAIL_PAGE_SIZE;
  const visibleAnswers = submission.answers.slice(start, start + DETAIL_PAGE_SIZE);
  const percent = submission.maxScore ? Math.round(submission.score / submission.maxScore * 100) : 0;
  const changePage = (nextPage: number) => {
    setPage(Math.max(0, Math.min(nextPage, pages - 1)));
    window.requestAnimationFrame(() => document.getElementById(`submission-${submission.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const pager = <ContentPager label="Ответы" page={page} pages={pages} start={start} end={Math.min(start + DETAIL_PAGE_SIZE, submission.answers.length)} total={submission.answers.length} onChange={changePage} />;
  return <article className="submission-card" id={`submission-${submission.id}`}><button type="button" className="submission-summary" aria-expanded={expanded} onClick={() => { if (!expanded) setPage(0); onToggle(); }}><span className="student mint">{initials(submission.studentName)}</span><div><strong>{submission.studentName}</strong><small>{submission.studentCode ? `Код: ${submission.studentCode} · ` : ""}Попытка {submission.attemptNumber} · {new Date(submission.submittedAt).toLocaleString("ru-RU")}</small></div><b>{submission.score}/{submission.maxScore}<small>{percent}%</small></b><em>{expanded ? "−" : "+"}</em></button>{expanded && <div className="submission-answer-pages">{pages > 1 && pager}<div className="submission-answers">{visibleAnswers.map((answer, index) => <div className={`submission-answer ${answer.status}`} key={answer.id}><span>{start + index + 1}</span><div><h4>{answer.prompt}</h4><p><b>Ответ ученика:</b> {answer.answerText || "—"}</p><p><b>Правильный ответ:</b> {answer.correctAnswer}</p>{answer.feedback && <small>{answer.feedback}</small>}</div><strong>{answer.score}/{answer.points}</strong></div>)}</div>{pages > 1 && pager}</div>}</article>;
}

function DeleteAssignmentModal({ assignment, busy, onClose, onDelete }: { assignment: Assignment; busy: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  return <div className="modal-backdrop"><section className="modal delete-modal" role="dialog" aria-modal="true" aria-labelledby="delete-assignment-title"><header><div><span className="modal-step">НЕОБРАТИМОЕ ДЕЙСТВИЕ</span><h2 id="delete-assignment-title">Удалить задание?</h2></div><button className="close" onClick={onClose} aria-label="Закрыть" disabled={busy}>×</button></header><div className="delete-content"><p>Задание <strong>«{assignment.title}»</strong> будет удалено навсегда.</p><div className="delete-summary"><span>{assignment.questionCount}<small>вопросов</small></span><span>{assignment.submitted}<small>результатов</small></span></div>{assignment.submitted > 0 && <div className="delete-warning">Вместе с заданием удалятся ответы учеников и статистика. Восстановить их не получится.</div>}<footer><button className="secondary" onClick={onClose} disabled={busy}>Отмена</button><button className="danger-button" onClick={onDelete} disabled={busy}>{busy ? "Удаляем…" : "Удалить навсегда"}</button></footer></div></section></div>;
}

function DeleteStudentModal({ student, busy, onClose, onDelete }: { student: Student; busy: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  return <div className="modal-backdrop"><section className="modal delete-modal" role="dialog" aria-modal="true" aria-labelledby="delete-student-title"><header><div><span className="modal-step">НЕОБРАТИМОЕ ДЕЙСТВИЕ</span><h2 id="delete-student-title">Удалить ученика?</h2></div><button className="close" onClick={onClose} aria-label="Закрыть" disabled={busy}>×</button></header><div className="delete-content"><p>Ученик <strong>«{student.name}»</strong> будет удалён из общего журнала.</p><div className="delete-summary"><span>{student.assignmentsCompleted}<small>заданий</small></span><span>{student.attempts}<small>попыток</small></span></div><div className="delete-warning">Удалятся все отправленные ответы, результаты и незавершённые черновики этого ученика. Задания и работы других учеников сохранятся. Восстановить данные не получится.</div><footer><button className="secondary" onClick={onClose} disabled={busy}>Отмена</button><button className="danger-button" onClick={onDelete} disabled={busy}>{busy ? "Удаляем…" : "Удалить ученика"}</button></footer></div></section></div>;
}

function CloseAssignmentModal({ assignment, busy, onClose, onConfirm }: { assignment: Assignment; busy: boolean; onClose: () => void; onConfirm: () => Promise<void> }) {
  return <div className="modal-backdrop"><section className="modal status-modal" role="dialog" aria-modal="true" aria-labelledby="close-assignment-title"><header><div><span className="modal-step">ИЗМЕНЕНИЕ ДОСТУПА</span><h2 id="close-assignment-title">Закрыть задание?</h2></div><button className="close" onClick={onClose} aria-label="Закрыть окно" disabled={busy}>×</button></header><div className="status-content"><p>Ученики больше не смогут открыть <strong>«{assignment.title}»</strong> и отправить ответы.</p><div className="status-warning"><span>i</span><p>Задание и уже полученные результаты сохранятся. Его можно будет снова открыть в любой момент.</p></div><footer><button className="secondary" onClick={onClose} disabled={busy}>Отмена</button><button className="status-confirm" onClick={onConfirm} disabled={busy}>{busy ? "Закрываем…" : "Закрыть задание"}</button></footer></div></section></div>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: User) => void }) {
  const [mode, setMode] = useState<"register" | "login">("login"); const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [message, setMessage] = useState(""); const [retryConnection, setRetryConnection] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { const onOnline = () => { if (retryConnection) setMessage("Соединение восстановлено. Повторите вход."); }; window.addEventListener("online", onOnline); return () => window.removeEventListener("online", onOnline); }, [retryConnection]);
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setMessage(""); setRetryConnection(false); try { const data = await api<{ user: User }>(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify({ name, email, password }) }); onAuthenticated(data.user); } catch (error) { const text = error instanceof Error ? error.message : "Не удалось войти"; setMessage(text); setRetryConnection(error instanceof ConnectionError); if (text.includes("уже зарегистрирован")) setMode("login"); } finally { setBusy(false); } };
  return <main className="auth-page"><section className="auth-story"><div className="brand auth-brand"><span className="brand-mark">п</span><span>Проверяй</span></div><div><span className="ai-pill">ДЛЯ ПРЕПОДАВАТЕЛЯ</span><h1>Домашние задания<br />без рутины</h1><p>Создавайте задания, делитесь одной ссылкой и просто отслеживайте готовые результаты.</p></div><div className="auth-proof"><strong>✓</strong><span>Все ответы проверяются автоматически<br /><small>Данные хранятся в общей защищённой базе</small></span></div></section><section className="auth-panel"><form onSubmit={submit}><span className="modal-step">{mode === "register" ? "ПЕРВЫЙ ЗАПУСК" : "СНОВА ЗДРАВСТВУЙТЕ"}</span><h2>{mode === "register" ? "Создайте аккаунт" : "Войдите в аккаунт"}</h2><p>{mode === "register" ? "Первый аккаунт станет владельцем приложения." : "Используйте данные преподавателя."}</p>{mode === "register" && <label>Имя<input value={name} onChange={event => setName(event.target.value)} placeholder="Светлана" autoComplete="name" /></label>}<label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="teacher@example.com" autoComplete="email" /></label><label>Пароль<input type="password" minLength={8} value={password} onChange={event => setPassword(event.target.value)} placeholder="Минимум 8 символов" autoComplete={mode === "register" ? "new-password" : "current-password"} /></label>{message && <div className="form-error" role="alert" aria-live="polite">{message}</div>}<button className="primary auth-submit" disabled={busy}>{busy ? "Подождите…" : mode === "register" ? "Создать аккаунт →" : retryConnection ? "Повторить вход →" : "Войти →"}</button><button type="button" className="auth-switch" onClick={() => { setMode(mode === "register" ? "login" : "register"); setMessage(""); setRetryConnection(false); }}>{mode === "register" ? "Аккаунт уже есть? Войти" : "Первый запуск? Создать владельца"}</button>{mode === "login" && <p className="forgot-note">Забыли пароль? Попросите администратора создать одноразовую ссылку восстановления.</p>}</form></section></main>;
}

function NavButton({ active, onClick, icon, label, badge }: { active: boolean; onClick: () => void; icon: string; label: string; badge?: number }) { return <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}><NavIcon>{icon}</NavIcon>{label}{badge ? <b>{badge}</b> : null}</button>; }

function Overview({ assignments, students, submissions, onCreate, onResults, onOpen, onShare, onStatus, onDelete }: { assignments: Assignment[]; students: Student[]; submissions: number; onCreate: () => void; onResults: () => void; onOpen: (assignment: Assignment) => void; onShare: (assignment: Assignment) => void; onStatus: (assignment: Assignment) => void; onDelete: (assignment: Assignment) => void }) {
  return <div className="content-grid"><div className="main-column"><section className="hero-card"><div className="hero-copy"><span className="ai-pill">✦ АВТОМАТИЧЕСКАЯ ПРОВЕРКА</span><h2>Вы только следите<br />за результатами</h2><p>Система сразу проверяет каждый ответ, выставляет итог и сохраняет его в журнале.</p><button onClick={onCreate}>Создать задание <span>→</span></button></div><div className="hero-visual" aria-hidden="true"><div className="paper paper-back"><span /><span /><span /></div><div className="paper paper-front"><i>✓</i><b>{assignments.length || "0"}</b><small>активных заданий</small><span /><span /></div><div className="spark one">✦</div></div></section><TaskSection assignments={assignments.slice(0, 4)} onOpen={onOpen} onShare={onShare} onCreate={onCreate} onStatus={onStatus} onDelete={onDelete} /></div><aside className="right-column"><section className="review-card"><div className="review-top"><span>✓</span><div><strong>{submissions}</strong><small>работ проверено</small></div></div><p>Все полученные ответы уже оценены. Ручных решений не требуется.</p><button onClick={onResults}>Смотреть результаты <span>→</span></button></section><section className="activity-card"><div className="section-heading compact"><div><h3>Последние ученики</h3></div></div>{students.length ? students.slice(0, 3).map((student, index) => <Activity key={`${student.name}-${index}`} student={student} tone={["purple", "coral", "blue"][index]} />) : <p className="quiet-copy">Ученики появятся после первой отправленной работы.</p>}</section><section className="tip"><span>✦</span><div><strong>Для точной оценки</strong><p>Добавляйте допустимые варианты короткого ответа при создании задания.</p></div></section></aside></div>;
}

function TaskSection({ assignments, onOpen, onShare, onCreate, onStatus, onDelete }: { assignments: Assignment[]; onOpen: (assignment: Assignment) => void; onShare: (assignment: Assignment) => void; onCreate: () => void; onStatus: (assignment: Assignment) => void; onDelete: (assignment: Assignment) => void }) { return <section className="section-block"><div className="section-heading"><div><h3>Активные задания</h3><p>Данные синхронизируются между всеми устройствами</p></div></div>{assignments.length ? <div className="task-list">{assignments.map(item => <TaskCard key={item.id} assignment={item} onOpen={onOpen} onShare={onShare} onStatus={onStatus} onDelete={onDelete} />)}</div> : <EmptyTasks onCreate={onCreate} />}</section>; }

function TaskCard({ assignment, onOpen, onShare, onStatus, onDelete }: { assignment: Assignment; onOpen: (assignment: Assignment) => void; onShare: (assignment: Assignment) => void; onStatus: (assignment: Assignment) => void; onDelete: (assignment: Assignment) => void }) { const closed = assignment.status === "closed"; return <article className={`task-card ${closed ? "closed" : ""}`}><button className="task-open-icon subject-icon lavender" onClick={() => onOpen(assignment)} aria-label={`Открыть задание «${assignment.title}»`}>{assignment.questionCount}</button><button className="task-info task-open-info" onClick={() => onOpen(assignment)} aria-label={`Посмотреть задание «${assignment.title}»`}><span className="task-title"><span className="task-name">{assignment.title}</span><span className={`status ${closed ? "closed" : "live"}`}>{closed ? "Закрыто" : "Автопроверка"}</span></span><span className="task-meta">{assignment.subject} · {assignment.groupName} · {assignment.questionCount} вопр. · {attemptsLabel(assignment.maxAttempts).toLocaleLowerCase("ru-RU")}</span><small className="task-owner">Автор: {assignment.ownerName}</small><span className="progress-row"><strong>{assignment.submitted}</strong><span>попыток проверено</span><b>Посмотреть →</b></span></button><div className="deadline"><small>СРОК</small><strong>{formatDue(assignment.dueAt)}</strong></div><div className="task-actions"><button className="share-button" onClick={() => onShare(assignment)} aria-label={`Скопировать ссылку на задание «${assignment.title}»`}>Ссылка ↗</button><button className="status-button" onClick={() => onStatus(assignment)} aria-label={`${closed ? "Открыть" : "Закрыть"} задание «${assignment.title}»`}>{closed ? "Открыть" : "Закрыть"}</button><button className="delete-button" onClick={() => onDelete(assignment)} aria-label={`Удалить задание «${assignment.title}»`} title="Удалить навсегда"><span aria-hidden="true">⌫</span><span className="delete-label">Удалить</span></button></div></article>; }

function EmptyTasks({ onCreate }: { onCreate: () => void }) { return <div className="empty-inline"><span>＋</span><div><strong>Создайте первое задание</strong><p>После сохранения появится настоящая ссылка для учеников.</p></div><button onClick={onCreate}>Начать</button></div>; }
function Activity({ student, tone }: { student: Student; tone: string }) { const result = student.maxScore ? `${scorePercent(student.score, student.maxScore)}%` : "—"; return <div className="activity"><div className={`student ${tone}`}>{initials(student.name)}</div><div><strong>{student.name}</strong><p>{student.assignmentsCompleted} заданий · {student.attempts} попыток</p></div><span className="score good">{result}</span></div>; }

function Assignments({ assignments, onCreate, onOpen, onShare, onStatus, onDelete }: { assignments: Assignment[]; onCreate: () => void; onOpen: (assignment: Assignment) => void; onShare: (assignment: Assignment) => void; onStatus: (assignment: Assignment) => void; onDelete: (assignment: Assignment) => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [subject, setSubject] = useState("all");
  const [group, setGroup] = useState("all");
  const checked = assignments.reduce((n, item) => n + item.submitted, 0);
  const active = assignments.filter(item => item.status === "active").length;
  const subjects = [...new Set(assignments.map(item => item.subject))].sort((a, b) => a.localeCompare(b, "ru"));
  const groups = [...new Set(assignments.map(item => item.groupName))].sort((a, b) => a.localeCompare(b, "ru"));
  const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
  const filtered = assignments.filter(item => {
    const matchesQuery = !normalizedQuery || `${item.title} ${item.subject} ${item.groupName}`.toLocaleLowerCase("ru-RU").includes(normalizedQuery);
    return matchesQuery && (status === "all" || item.status === status) && (subject === "all" || item.subject === subject) && (group === "all" || item.groupName === group);
  });
  const resetFilters = () => { setQuery(""); setStatus("all"); setSubject("all"); setGroup("all"); };

  return <div className="page-stack"><section className="stats-row"><Stat value={active} label="Активных заданий" /><Stat value={checked} label="Ответов получено" /><Stat value={checked} label="Проверено автоматически" /></section><section className="section-block large"><div className="section-heading"><div><h3>Все задания</h3><p>Откройте задание, чтобы посмотреть вопросы и правильные ответы</p></div><button className="text-button" onClick={onCreate}>＋ Добавить</button></div>{assignments.length ? <><div className="assignment-filters"><label className="assignment-search"><span>⌕</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Название, предмет или класс" aria-label="Поиск заданий" /></label><select value={status} onChange={event => setStatus(event.target.value)} aria-label="Статус задания"><option value="all">Все статусы</option><option value="active">Активные</option><option value="closed">Закрытые</option></select><select value={subject} onChange={event => setSubject(event.target.value)} aria-label="Предмет"><option value="all">Все предметы</option>{subjects.map(value => <option value={value} key={value}>{value}</option>)}</select><select value={group} onChange={event => setGroup(event.target.value)} aria-label="Класс"><option value="all">Все классы</option>{groups.map(value => <option value={value} key={value}>{value}</option>)}</select></div>{filtered.length ? <div className="task-list">{filtered.map(item => <TaskCard key={item.id} assignment={item} onOpen={onOpen} onShare={onShare} onStatus={onStatus} onDelete={onDelete} />)}</div> : <div className="filter-empty"><span>⌕</span><strong>Задания не найдены</strong><p>Измените запрос или сбросьте фильтры.</p><button onClick={resetFilters}>Сбросить фильтры</button></div>}</> : <EmptyTasks onCreate={onCreate} />}</section></div>;
}
function Stat({ value, label }: { value: number; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Students({ students, submissions, onOpen }: { students: Student[]; submissions: number; onOpen: (student: Student) => void }) { const [currentTime] = useState(() => Date.now()); return <div className="page-stack"><section className="stats-row"><Stat value={students.length} label="Учеников" /><Stat value={submissions} label="Всего попыток" /><Stat value={students.filter(item => currentTime - item.lastSubmittedAt < 86400000).length} label="Активны сегодня" /></section><section className="section-block large"><div className="section-heading"><div><h3>Ученики</h3><p>Откройте карточку, чтобы увидеть историю и динамику результатов</p></div></div>{students.length ? <div className="student-table"><div className="table-head"><span>УЧЕНИК</span><span>ЗАДАНИЙ</span><span>СРЕДНИЙ РЕЗУЛЬТАТ</span></div>{students.map((item, index) => <button type="button" className="student-row" key={item.key} onClick={() => onOpen(item)} aria-label={`Открыть результаты ученика ${item.name}`}><span className={`student ${["purple", "coral", "blue", "mint"][index % 4]}`}>{initials(item.name)}</span><span className="student-row-name"><strong>{item.name}</strong><small>{item.code ? `Код: ${item.code}` : "Без кода"}</small></span><span className="student-row-count"><b>{item.assignmentsCompleted}</b><small>{item.attempts} попыток</small></span><b>{item.maxScore ? `${scorePercent(item.score, item.maxScore)}%` : "—"}</b></button>)}</div> : <div className="empty-inline"><span>♙</span><div><strong>Пока нет учеников</strong><p>Они появятся здесь после отправки задания.</p></div></div>}</section></div>; }

function StudentDetailModal({ student, detail, loading, error, onOpenAttempt, onDelete, onClose }: { student: Student; detail: StudentDetail | null; loading: boolean; error: string; onOpenAttempt: (attempt: StudentHistory) => void; onDelete: () => void; onClose: () => void }) {
  const profile = detail?.student ?? student;
  return <div className="modal-backdrop"><section className="modal student-detail-modal" role="dialog" aria-modal="true" aria-labelledby="student-detail-title"><header><div><span className="modal-step">КАРТОЧКА УЧЕНИКА</span><h2 id="student-detail-title">{profile.name}</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><div className="student-detail-content">{loading ? <div className="student-profile-loading" role="status">Собираем историю результатов…</div> : error ? <div className="form-error">{error}</div> : detail ? <><div className="student-profile-identity"><span className="student mint">{initials(detail.student.name)}</span><div><strong>{detail.student.name}</strong><small>{detail.student.code ? `Код ученика: ${detail.student.code}` : "Код не указан — история объединяется по имени"}</small></div></div><div className="student-profile-stats"><div><small>ЗАДАНИЙ</small><strong>{detail.student.assignmentsCompleted}</strong></div><div><small>ПОПЫТОК</small><strong>{detail.student.attempts}</strong></div><div><small>СРЕДНИЙ РЕЗУЛЬТАТ</small><strong>{detail.student.averagePercent}%</strong></div><div><small>ПОСЛЕДНЯЯ АКТИВНОСТЬ</small><strong>{new Date(detail.student.lastSubmittedAt).toLocaleDateString("ru-RU")}</strong></div></div>{!detail.student.code && <div className="student-profile-warning">Для более точной истории используйте один постоянный код ученика во всех заданиях.</div>}<section className="student-trend"><div><span>ДИНАМИКА</span><h3>Последние результаты</h3></div><StudentTrendChart items={detail.trend} /></section><section className="student-history"><div><span>ИСТОРИЯ</span><h3>Все попытки</h3></div>{detail.history.map(item => <button type="button" className="student-history-item" key={item.submissionId} onClick={() => onOpenAttempt(item)} aria-label={`Открыть разбор попытки ${item.attemptNumber} задания «${item.title}»`}><div><strong>{item.title}</strong><small>{item.subject} · {item.groupName} · {new Date(item.submittedAt).toLocaleString("ru-RU")}</small><small>Попытка {item.attemptNumber}{item.maxAttempts === null ? " · без ограничений" : ` из ${item.maxAttempts}`} · Автор: {item.ownerName}</small></div><span className={`student-history-score ${item.status === "review" ? "pending" : item.percent >= 70 ? "good" : "low"}`}><b>{item.score}/{item.maxScore}</b><small>{item.percent}%</small><em>Разбор →</em></span></button>)}</section></> : null}</div><footer><button className="secondary-danger" onClick={onDelete} disabled={loading || Boolean(error)}>Удалить ученика</button><button className="primary" onClick={onClose}>Закрыть</button></footer></section></div>;
}

function StudentTrendChart({ items }: { items: StudentDetail["trend"] }) {
  if (items.length < 2) return <div className="student-trend-empty">Динамика появится после выполнения двух разных заданий.</div>;
  const width = 600; const height = 170; const side = 28; const usableWidth = width - side * 2; const usableHeight = height - side * 2;
  const points = items.map((item, index) => ({ ...item, x: side + index * usableWidth / Math.max(1, items.length - 1), y: side + (100 - item.percent) / 100 * usableHeight }));
  return <div className="student-trend-visual"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Динамика результатов: ${items.map(item => `${item.percent}%`).join(", ")}`}><line x1={side} y1={side} x2={width - side} y2={side} /><line x1={side} y1={height / 2} x2={width - side} y2={height / 2} /><line x1={side} y1={height - side} x2={width - side} y2={height - side} /><polyline points={points.map(point => `${point.x},${point.y}`).join(" ")} />{points.map(point => <g key={point.submissionId}><circle cx={point.x} cy={point.y} r="6" /><text x={point.x} y={Math.max(14, point.y - 12)} textAnchor="middle">{point.percent}%</text></g>)}</svg><div><span>{new Date(items[0].submittedAt).toLocaleDateString("ru-RU")}</span><span>{new Date(items.at(-1)!.submittedAt).toLocaleDateString("ru-RU")}</span></div></div>;
}

type CreatePayload = { title: string; subject: string; groupName: string; instructionsText: string; dueAt: string | null; maxAttempts: number | null; questions: ImportedQuestion[]; materialFiles: File[] };
type PdfPairPhase = "idle" | "recognizing" | "ready" | "error";
type PdfPairDraft = {
  id: string;
  practiceFile: File | null;
  keysFile: File | null;
  questions: ImportedQuestion[];
  summary: string;
  warnings: string[];
  error: string;
  phase: PdfPairPhase;
  editingQuestionIndex: number | null;
  excludedQuestionIndexes: number[];
};

const MAX_PDF_PAIRS = 5;
const MAX_IMPORTED_QUESTIONS = 1000;

function emptyPdfPair(): PdfPairDraft {
  return { id: crypto.randomUUID(), practiceFile: null, keysFile: null, questions: [], summary: "", warnings: [], error: "", phase: "idle", editingQuestionIndex: null, excludedQuestionIndexes: [] };
}

function includedPairQuestions(pair: PdfPairDraft) {
  const excluded = new Set(pair.excludedQuestionIndexes);
  return pair.questions.filter((_, index) => !excluded.has(index));
}

function testOptionsValid(options: string[], correctAnswer: string) {
  const normalized = options.map(normalizeTestOption);
  return normalized.length >= 2 && normalized.every(Boolean) && new Set(normalized).size === normalized.length && normalized.includes(normalizeTestOption(correctAnswer));
}

function importedQuestionFieldsValid(item: ImportedQuestion) {
  return Boolean(item.prompt.trim() && item.correctAnswer.trim() && (item.points === 1 || item.points === 2) && (item.type === "text" || testOptionsValid(item.options, item.correctAnswer)));
}
function importedQuestionValid(item: ImportedQuestion) {
  return !item.needsReview && importedQuestionFieldsValid(item);
}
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
  const [points, setPoints] = useState<1 | 2>(1);
  const [dueAt, setDueAt] = useState("");
  const [maxAttempts, setMaxAttempts] = useState<number | null>(null);
  const [instructionsText, setInstructionsText] = useState("");
  const [materialFiles, setMaterialFiles] = useState<File[]>([]);
  const [pdfPairs, setPdfPairs] = useState<PdfPairDraft[]>(() => [emptyPdfPair()]);
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [message, setMessage] = useState("");
  const recognized = pdfPairs.flatMap(pair => pair.questions);
  const imported = pdfPairs.flatMap(includedPairQuestions);
  const excludedImported = recognized.length - imported.length;
  const importedNeedsReview = imported.filter(item => !importedQuestionValid(item)).length;
  const manualValid = question.trim() && correct.trim() && (type === "text" || testOptionsValid(options, correct));
  const pairsReady = pdfPairs.every(pair => pair.practiceFile && pair.keysFile && pair.phase === "ready" && pair.questions.length > 0);
  const importedValid = pairsReady && imported.length > 0 && imported.length <= MAX_IMPORTED_QUESTIONS && imported.every(importedQuestionValid);
  const valid = Boolean(!importBusy && title.trim() && subject.trim() && groupName.trim() && (method === "pdf" ? importedValid : manualValid));

  const resetPairFile = (pairId: string, field: "practiceFile" | "keysFile", file: File | null) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? { ...pair, [field]: file, questions: [], summary: "", warnings: [], error: "", phase: "idle", editingQuestionIndex: null, excludedQuestionIndexes: [] } : pair));
    setMessage("");
  };
  const addPdfPair = () => {
    setPdfPairs(items => items.length >= MAX_PDF_PAIRS ? items : [...items, emptyPdfPair()]);
    setMessage("");
  };
  const removePdfPair = (pairId: string) => {
    setPdfPairs(items => items.length === 1 ? items : items.filter(pair => pair.id !== pairId));
    setMessage("");
  };
  const chooseMaterials = (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files).slice(0, MAX_MATERIAL_FILES);
    const invalid = selected.find(file => file.size > MAX_MATERIAL_SIZE || !/\.(pdf|png|jpe?g|webp)$/i.test(file.name));
    if (files.length > MAX_MATERIAL_FILES) { setMessage(`Можно прикрепить не более ${MAX_MATERIAL_FILES} файлов`); return; }
    if (invalid) { setMessage(`${invalid.name}: поддерживаются PDF, JPG, PNG и WebP до 8 МБ`); return; }
    setMaterialFiles(selected); setMessage("");
  };
  const recognize = async () => {
    if (!pdfPairs.every(pair => pair.practiceFile && pair.keysFile)) {
      setMessage("Для каждого комплекта выберите PDF с заданием и PDF с ключами");
      return;
    }
    setImportBusy(true); setMessage("");
    let titleAssigned = Boolean(title.trim());
    let reloadNeeded = false;
    for (const draft of pdfPairs) {
      setPdfPairs(items => items.map(pair => pair.id === draft.id ? { ...pair, phase: "recognizing", questions: [], summary: "", warnings: [], error: "", editingQuestionIndex: null, excludedQuestionIndexes: [] } : pair));
      try {
        const result = await importPdfPair(draft.practiceFile!, draft.keysFile!);
        const questions = result.questions.map(item => ({ ...item, points }));
        setPdfPairs(items => items.map(pair => pair.id === draft.id ? { ...pair, phase: "ready", questions, summary: `${result.format}: ${result.summary}`, warnings: result.warnings ?? [], error: "", editingQuestionIndex: null, excludedQuestionIndexes: [] } : pair));
        if (!titleAssigned) { setTitle(result.title); titleAssigned = true; }
      } catch (error) {
        const text = error instanceof Error ? error.message : "Не удалось распознать PDF";
        const staleModule = /dynamically imported module|loading chunk|importing a module script failed/i.test(text);
        const pairError = staleModule ? "Приложение обновилось. После перезагрузки выберите PDF ещё раз." : text;
        setPdfPairs(items => items.map(pair => pair.id === draft.id ? { ...pair, phase: "error", questions: [], summary: "", warnings: [], error: pairError, editingQuestionIndex: null, excludedQuestionIndexes: [] } : pair));
        if (staleModule) { reloadNeeded = true; break; }
      }
    }
    setImportBusy(false);
    if (reloadNeeded) {
      setMessage("Приложение обновилось. Перезагружаем страницу…");
      window.setTimeout(() => window.location.reload(), 900);
    }
  };
  const updateImportedQuestion = (pairId: string, index: number, patch: Partial<ImportedQuestion>) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? { ...pair, questions: pair.questions.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      return { ...item, ...patch };
    }) } : pair));
  };
  const updateImportedOption = (pairId: string, questionIndex: number, optionIndex: number, value: string) => {
    setPdfPairs(items => items.map(pair => {
      if (pair.id !== pairId) return pair;
      return { ...pair, questions: pair.questions.map((item, itemIndex) => {
        if (itemIndex !== questionIndex) return item;
        const previous = item.options[optionIndex];
        const nextOptions = item.options.map((option, index) => index === optionIndex ? value : option);
        return { ...item, options: nextOptions, correctAnswer: item.correctAnswer === previous ? value : item.correctAnswer };
      }) };
    }));
  };
  const toggleImportedEditor = (pairId: string, index: number | null) => {
    setPdfPairs(items => items.map(pair => ({ ...pair, editingQuestionIndex: pair.id === pairId ? index : null })));
  };
  const resolveImportedQuestion = (pairId: string, index: number) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? { ...pair, questions: pair.questions.map((item, itemIndex) => itemIndex === index && importedQuestionFieldsValid(item) ? { ...item, needsReview: false, reviewReason: undefined } : item) } : pair));
  };
  const excludeImportedQuestion = (pairId: string, index: number) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? {
      ...pair,
      excludedQuestionIndexes: [...new Set([...pair.excludedQuestionIndexes, index])].sort((left, right) => left - right),
      editingQuestionIndex: pair.editingQuestionIndex === index ? null : pair.editingQuestionIndex,
    } : pair));
  };
  const excludeReviewQuestions = (pairId: string) => {
    setPdfPairs(items => items.map(pair => {
      if (pair.id !== pairId) return pair;
      const unresolved = pair.questions.flatMap((item, index) => !pair.excludedQuestionIndexes.includes(index) && !importedQuestionValid(item) ? [index] : []);
      return { ...pair, excludedQuestionIndexes: [...new Set([...pair.excludedQuestionIndexes, ...unresolved])].sort((left, right) => left - right), editingQuestionIndex: null };
    }));
  };
  const restoreImportedQuestion = (pairId: string, index: number) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? { ...pair, excludedQuestionIndexes: pair.excludedQuestionIndexes.filter(item => item !== index) } : pair));
  };
  const restoreAllImportedQuestions = (pairId: string) => {
    setPdfPairs(items => items.map(pair => pair.id === pairId ? { ...pair, excludedQuestionIndexes: [] } : pair));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (!valid) return; setBusy(true); setMessage("");
    const questions: ImportedQuestion[] = method === "pdf" ? pdfPairs.flatMap(includedPairQuestions) : [{
      type,
      prompt: question,
      correctAnswer: correct,
      options: type === "test" ? options : [],
      acceptedAnswers: type === "text" ? accepted.split(/[;\n]+/).map(value => value.trim()).filter(Boolean) : [],
      points,
    }];
    try { await onCreate({ title, subject, groupName, instructionsText, dueAt: dueAt ? new Date(dueAt).toISOString() : null, maxAttempts, questions, materialFiles }); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось создать задание"); setBusy(false); }
  };

  return <div className="modal-backdrop"><section className="modal create-modal import-modal" role="dialog" aria-modal="true" aria-labelledby="create-task-title"><header><div><span className="modal-step">НОВОЕ ЗАДАНИЕ</span><h2 id="create-task-title">{method === "pdf" ? "Загрузите задания и ключи" : "Что будем проверять?"}</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><form onSubmit={submit}>
    <div className="creation-method" role="tablist" aria-label="Способ создания"><button type="button" role="tab" aria-selected={method === "pdf"} className={method === "pdf" ? "selected" : ""} onClick={() => { setMethod("pdf"); setMessage(""); }}>Из PDF-комплектов</button><button type="button" role="tab" aria-selected={method === "manual"} className={method === "manual" ? "selected" : ""} onClick={() => { setMethod("manual"); setMessage(""); }}>Вручную</button></div>
    {method === "manual" && <div className="type-choice"><button type="button" className={type === "test" ? "selected" : ""} onClick={() => setType("test")}><span>ABC</span><strong>Тест</strong><small>Один вариант ответа</small></button><button type="button" className={type === "text" ? "selected" : ""} onClick={() => setType("text")}><span>Aa</span><strong>Своими словами</strong><small>Автоматическая оценка</small></button></div>}
    <div className="form-grid">
      <label className="wide">Название задания<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Например, Questions Practice" /></label><label>Предмет<input value={subject} onChange={event => setSubject(event.target.value)} /></label><label>Класс<input value={groupName} onChange={event => setGroupName(event.target.value)} /></label><label>Срок выполнения<input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></label><label>Количество попыток<select value={maxAttempts ?? ""} onChange={event => setMaxAttempts(event.target.value ? Number(event.target.value) : null)}><option value="">Без ограничений</option><option value="1">1 попытка</option><option value="2">2 попытки</option><option value="3">3 попытки</option></select><small className="hint">При лимите ученику потребуется постоянный код.</small></label>
      <section className="wide points-choice"><div><strong>Баллы за правильный ответ</strong><small>Можно изменить отдельно у каждого распознанного вопроса</small></div><div><button type="button" disabled={importBusy || busy} className={points === 1 ? "selected" : ""} onClick={() => { setPoints(1); setPdfPairs(items => items.map(pair => ({ ...pair, questions: pair.questions.map(item => ({ ...item, points: 1 })) }))); }}>1 балл</button><button type="button" disabled={importBusy || busy} className={points === 2 ? "selected" : ""} onClick={() => { setPoints(2); setPdfPairs(items => items.map(pair => ({ ...pair, questions: pair.questions.map(item => ({ ...item, points: 2 })) }))); }}>2 балла</button></div></section>
      <section className="wide briefing-editor"><div><strong>Памятка перед тестом <small>необязательно</small></strong><p>Ученик увидит правила и материалы до начала задания.</p></div><textarea value={instructionsText} onChange={event => setInstructionsText(event.target.value)} maxLength={10000} placeholder="Напишите правила, формулы, подсказки или порядок выполнения…" /><label className="material-picker"><input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" onChange={event => chooseMaterials(event.target.files)} /><span>＋ Прикрепить PDF или изображения</span><small>До {MAX_MATERIAL_FILES} файлов, каждый до 8 МБ</small></label>{materialFiles.length > 0 && <div className="material-file-list">{materialFiles.map((file, index) => <div key={`${file.name}-${file.lastModified}`}><b>{/\.pdf$/i.test(file.name) ? "PDF" : "IMG"}</b><span>{file.name}<small>{formatBytes(file.size)}</small></span><button type="button" aria-label={`Убрать ${file.name}`} onClick={() => setMaterialFiles(items => items.filter((_, itemIndex) => itemIndex !== index))}>×</button></div>)}</div>}</section>
      {method === "pdf" ? <>
        <div className="wide pdf-pair-list">{pdfPairs.map((pair, index) => <PdfPairEditor key={pair.id} pair={pair} index={index} total={pdfPairs.length} questionOffset={pdfPairs.slice(0, index).reduce((sum, item) => sum + includedPairQuestions(item).length, 0)} busy={importBusy || busy} onPractice={file => resetPairFile(pair.id, "practiceFile", file)} onKeys={file => resetPairFile(pair.id, "keysFile", file)} onRemove={() => removePdfPair(pair.id)} onToggleEditor={questionIndex => toggleImportedEditor(pair.id, questionIndex)} onResolveQuestion={questionIndex => resolveImportedQuestion(pair.id, questionIndex)} onUpdateQuestion={(questionIndex, patch) => updateImportedQuestion(pair.id, questionIndex, patch)} onUpdateOption={(questionIndex, optionIndex, value) => updateImportedOption(pair.id, questionIndex, optionIndex, value)} onExcludeQuestion={questionIndex => excludeImportedQuestion(pair.id, questionIndex)} onExcludeReview={() => excludeReviewQuestions(pair.id)} onRestoreQuestion={questionIndex => restoreImportedQuestion(pair.id, questionIndex)} onRestoreAll={() => restoreAllImportedQuestions(pair.id)} />)}</div>
        <div className="wide pdf-pair-controls"><button type="button" className="add-pdf-pair" disabled={pdfPairs.length >= MAX_PDF_PAIRS || importBusy || busy} onClick={addPdfPair}>＋ Добавить комплект PDF</button><span>{pdfPairs.length} из {MAX_PDF_PAIRS} комплектов</span></div>
        <div className="wide import-actions"><button type="button" className="recognize-button" disabled={!pdfPairs.every(pair => pair.practiceFile && pair.keysFile) || importBusy || busy} onClick={recognize}>{importBusy ? "Распознаём комплекты по очереди…" : recognized.length ? "Распознать все заново" : "Распознать все комплекты"}</button><span>PDF обрабатываются по очереди на вашем устройстве и не сохраняются.</span></div>
        <div className={`wide import-total ${imported.length > MAX_IMPORTED_QUESTIONS || importedNeedsReview || (pairsReady && imported.length === 0) ? "limit-error" : ""}`}><strong>{imported.length} вопросов войдут в задание</strong><span>{pairsReady ? `${pdfPairs.length} ${pdfPairs.length === 1 ? "комплект готов" : pdfPairs.length < 5 ? "комплекта готовы" : "комплектов готовы"}` : "Распознайте каждый добавленный комплект"}</span>{excludedImported > 0 && <p>{excludedImported} {excludedImported === 1 ? "вопрос исключён" : "вопросов исключено"}; их можно вернуть до создания ссылки.</p>}{importedNeedsReview > 0 && <p>{importedNeedsReview} {importedNeedsReview === 1 ? "ответ нужно указать или исключить" : "ответов нужно указать или исключить"}.</p>}{pairsReady && imported.length === 0 && <p>Верните хотя бы один вопрос, чтобы создать задание.</p>}{imported.length > MAX_IMPORTED_QUESTIONS && <p>В одном задании можно опубликовать до {MAX_IMPORTED_QUESTIONS} вопросов. Исключите лишние вопросы или комплект.</p>}</div>
      </> : <>
        <label className="wide">Вопрос<textarea value={question} onChange={event => setQuestion(event.target.value)} placeholder="Введите вопрос для ученика" /></label>{type === "test" && <div className="wide options-editor"><span className="options-editor-title">Варианты ответа</span>{options.map((option, index) => <div key={index}><span>{String.fromCharCode(65 + index)}</span><input aria-label={`Вариант ${index + 1}`} value={option} onChange={event => setOptions(options.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} placeholder={`Вариант ${index + 1}`} /></div>)}</div>}<label className="wide">{type === "test" ? "Правильный вариант (точно как выше)" : "Эталонный короткий ответ"}<input value={correct} onChange={event => setCorrect(event.target.value)} placeholder={type === "test" ? "Скопируйте правильный вариант" : "Например, x = 4"} /><small className="hint">{type === "test" ? "Выбранный вариант должен точно совпадать с одним из вариантов." : "Для короткого ответа система не учитывает регистр, пробелы и знаки препинания."}</small></label>{type === "text" && <label className="wide">Допустимые варианты ответа <small className="hint">Необязательно. Каждый вариант - с новой строки или через точку с запятой.</small><textarea value={accepted} onChange={event => setAccepted(event.target.value)} placeholder={"Например:\nx равен 4\nответ: 4"} /></label>}
      </>}
      {message && <div className="form-error wide">{message}</div>}
    </div><footer><button type="button" className="secondary" onClick={onClose}>Отмена</button><button className="primary" disabled={!valid || busy}>{busy ? "Создаём…" : method === "pdf" ? `Создать из ${imported.length || ""} готовых вопросов →` : "Создать и получить ссылку →"}</button></footer>
  </form></section></div>;
}

type PdfPairEditorProps = {
  pair: PdfPairDraft;
  index: number;
  total: number;
  questionOffset: number;
  busy: boolean;
  onPractice: (file: File | null) => void;
  onKeys: (file: File | null) => void;
  onRemove: () => void;
  onToggleEditor: (index: number | null) => void;
  onResolveQuestion: (index: number) => void;
  onUpdateQuestion: (index: number, patch: Partial<ImportedQuestion>) => void;
  onUpdateOption: (questionIndex: number, optionIndex: number, value: string) => void;
  onExcludeQuestion: (index: number) => void;
  onExcludeReview: () => void;
  onRestoreQuestion: (index: number) => void;
  onRestoreAll: () => void;
};

function PdfPairEditor({ pair, index, total, questionOffset, busy, onPractice, onKeys, onRemove, onToggleEditor, onResolveQuestion, onUpdateQuestion, onUpdateOption, onExcludeQuestion, onExcludeReview, onRestoreQuestion, onRestoreAll }: PdfPairEditorProps) {
  const editingIndex = pair.editingQuestionIndex;
  const editingQuestion = editingIndex === null ? null : pair.questions[editingIndex];
  const includedQuestions = pair.questions.flatMap((question, questionIndex) => pair.excludedQuestionIndexes.includes(questionIndex) ? [] : [{ question, questionIndex }]);
  const excludedQuestions = pair.excludedQuestionIndexes.flatMap(questionIndex => pair.questions[questionIndex] ? [{ question: pair.questions[questionIndex], questionIndex }] : []);
  const reviewQuestions = includedQuestions.filter(({ question }) => !importedQuestionValid(question));
  const readyQuestions = includedQuestions.filter(({ question }) => importedQuestionValid(question));
  const reviewCount = reviewQuestions.length;
  const questionNumber = (questionIndex: number) => questionOffset + includedQuestions.findIndex(item => item.questionIndex === questionIndex) + 1;
  const status = pair.phase === "recognizing" ? "Распознаём…" : pair.phase === "ready" ? reviewCount ? `${reviewCount} ответов ждут решения` : `${includedQuestions.length} вопросов войдут` : pair.phase === "error" ? "Нужна проверка" : pair.practiceFile && pair.keysFile ? "Готов к распознаванию" : "Выберите два PDF";
  return <section className={`pdf-pair-card ${pair.phase} ${reviewCount ? "needs-review" : ""}`}>
    <div className="pdf-pair-heading"><div><span>КОМПЛЕКТ {index + 1}</span><strong>{pair.practiceFile?.name.replace(/\.pdf$/i, "") || `Задание ${index + 1}`}</strong></div><div><small>{status}</small>{total > 1 && <button type="button" disabled={busy} onClick={onRemove} aria-label={`Удалить комплект ${index + 1}`}>Удалить</button>}</div></div>
    <div className="pdf-pair"><PdfPicker label="Задание для учеников" hint="PDF с вопросами" file={pair.practiceFile} disabled={busy} onChange={onPractice} /><PdfPicker label="Файл с ответами" hint="PDF с ключами" file={pair.keysFile} disabled={busy} onChange={onKeys} /></div>
    {pair.error && <div className="form-error pdf-pair-error">{pair.error}</div>}
    {pair.questions.length > 0 && <div className="import-preview">
      <div className={`import-success ${reviewCount ? "has-review" : ""}`}><span>{reviewCount ? "!" : "✓"}</span><div><strong>{reviewCount ? `${readyQuestions.length} готовы, ${reviewCount} требуют решения` : `${includedQuestions.length} вопросов войдут в задание`}</strong><small>{pair.summary} · {reviewCount ? "Укажите ответы или исключите спорные вопросы" : "Проверьте и при необходимости исключите вопросы"}{excludedQuestions.length ? ` · исключено: ${excludedQuestions.length}` : ""}</small></div></div>
      {pair.warnings.length > 0 && <div className="import-warnings">{pair.warnings.map((warning, warningIndex) => <p key={`${warning}-${warningIndex}`}>⚠ {warning}</p>)}</div>}
      {reviewQuestions.length > 0 && <section className="import-review-worklist" aria-label="Вопросы для ручной проверки"><header><div><strong>Нужно заполнить вручную</strong><small>Можно указать ответы или исключить спорные вопросы.</small></div><button type="button" disabled={busy} onClick={onExcludeReview}>Исключить все</button><b>{reviewQuestions.length}</b></header>{reviewQuestions.map(({ question, questionIndex }) => <ImportedQuestionEditor key={questionIndex} question={question} questionNumber={questionNumber(questionIndex)} reviewMode onUpdate={patch => onUpdateQuestion(questionIndex, patch)} onUpdateOption={(optionIndex, value) => onUpdateOption(questionIndex, optionIndex, value)} onRemove={() => onExcludeQuestion(questionIndex)} onDone={() => onResolveQuestion(questionIndex)} />)}</section>}
      {readyQuestions.length > 0 && <div className="preview-list">{readyQuestions.map(({ question, questionIndex }) => <div className={editingIndex === questionIndex ? "editing" : ""} key={questionIndex}><b>{questionNumber(questionIndex)}</b><p>{question.prompt}</p><span>{question.type === "test" ? `${question.options.length} вариантов` : "Короткий ответ"} · {question.points} {pointsLabel(question.points)}</span><em>Ответ: {question.correctAnswer}</em><div className="preview-question-actions"><button type="button" onClick={() => onToggleEditor(editingIndex === questionIndex ? null : questionIndex)}>{editingIndex === questionIndex ? "Свернуть" : "Изменить"}</button><button type="button" className="preview-exclude" disabled={busy} onClick={() => onExcludeQuestion(questionIndex)} aria-label={`Исключить вопрос ${questionNumber(questionIndex)}`} title="Исключить вопрос">×</button></div></div>)}</div>}
      {editingQuestion && editingIndex !== null && importedQuestionValid(editingQuestion) && !pair.excludedQuestionIndexes.includes(editingIndex) && <ImportedQuestionEditor question={editingQuestion} questionNumber={questionNumber(editingIndex)} onUpdate={patch => onUpdateQuestion(editingIndex, patch)} onUpdateOption={(optionIndex, value) => onUpdateOption(editingIndex, optionIndex, value)} onRemove={() => onExcludeQuestion(editingIndex)} onDone={() => onToggleEditor(null)} onClose={() => onToggleEditor(null)} />}
      {excludedQuestions.length > 0 && <details className="import-excluded"><summary><span><strong>Не войдут в задание</strong><small>Исключённые вопросы можно вернуть до создания ссылки.</small></span><b>{excludedQuestions.length}</b></summary><div>{excludedQuestions.map(({ question, questionIndex }) => <div key={questionIndex}><p>{question.prompt || `Вопрос ${questionIndex + 1}`}</p><button type="button" disabled={busy} onClick={() => onRestoreQuestion(questionIndex)}>Вернуть</button></div>)}<button type="button" className="restore-all" disabled={busy} onClick={onRestoreAll}>Вернуть все вопросы</button></div></details>}
    </div>}
  </section>;
}

function ImportedQuestionEditor({ question, questionNumber, reviewMode = false, onUpdate, onUpdateOption, onRemove, onDone, onClose }: { question: ImportedQuestion; questionNumber: number; reviewMode?: boolean; onUpdate: (patch: Partial<ImportedQuestion>) => void; onUpdateOption: (optionIndex: number, value: string) => void; onRemove: () => void; onDone: () => void; onClose?: () => void }) {
  return <div className={`import-question-editor ${reviewMode ? "needs-answer review-question-card" : ""}`}><div className="import-editor-heading"><div><span>ВОПРОС {questionNumber}</span><strong>{reviewMode ? "Ответ пропущен — укажите вручную" : "Исправьте распознанные данные"}</strong>{reviewMode && <small>{question.reviewReason ?? "Автоматически определить ответ не удалось."}</small>}</div>{onClose && <button type="button" onClick={onClose} aria-label="Свернуть редактор">×</button>}</div><label>Текст вопроса<textarea value={question.prompt} onChange={event => onUpdate({ prompt: event.target.value })} /></label><label>Баллы за правильный ответ<select value={question.points} onChange={event => onUpdate({ points: Number(event.target.value) === 2 ? 2 : 1 })}><option value="1">1 балл</option><option value="2">2 балла</option></select></label>{question.type === "test" ? <><div className="import-option-editor"><span className="import-option-label">Варианты ответа</span>{question.options.map((option, optionIndex) => <div key={optionIndex}><span>{String.fromCharCode(65 + optionIndex)}</span><input aria-label={`Вариант ${optionIndex + 1}`} value={option} onChange={event => onUpdateOption(optionIndex, event.target.value)} /></div>)}</div><label>Правильный вариант<select value={question.correctAnswer} onChange={event => onUpdate({ correctAnswer: event.target.value })}><option value="" disabled>Выберите правильный вариант</option>{question.options.map((option, optionIndex) => <option value={option} key={optionIndex}>{option || `Вариант ${optionIndex + 1}`}</option>)}</select></label></> : <><label>Правильный ответ<input value={question.correctAnswer} onChange={event => onUpdate({ correctAnswer: event.target.value })} placeholder="Введите эталонный ответ" /></label><label>Допустимые варианты<textarea value={question.acceptedAnswers.join("\n")} onChange={event => onUpdate({ acceptedAnswers: event.target.value.split(/\n+/).map(value => value.trim()).filter(Boolean) })} placeholder="Каждый вариант с новой строки" /></label></>}<div className="import-editor-actions"><button type="button" className="secondary-danger" onClick={onRemove}>Исключить вопрос</button><button type="button" className="primary" disabled={!importedQuestionFieldsValid(question)} onClick={onDone}>{reviewMode ? "Ответ указан" : "Готово"}</button></div></div>;
}

function PdfPicker({ label, hint, file, disabled = false, onChange }: { label: string; hint: string; file: File | null; disabled?: boolean; onChange: (file: File | null) => void }) {
  return <label className={`pdf-picker ${file ? "has-file" : ""} ${disabled ? "disabled" : ""}`}><input type="file" accept="application/pdf,.pdf" disabled={disabled} onChange={event => onChange(event.target.files?.[0] ?? null)} /><span className="pdf-icon">PDF</span><strong>{file?.name ?? label}</strong><small>{file ? `${Math.max(1, Math.round(file.size / 1024))} КБ` : hint}</small><em>{file ? "Заменить" : "Выбрать файл"}</em></label>;
}

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join("") || "У"; }
function formatDue(value: number | null) { if (!value) return "Без срока"; return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(value); }
function formatBytes(value: number) { return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(value / 1024))} КБ`; }
