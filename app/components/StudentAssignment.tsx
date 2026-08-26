"use client";

import Image from "next/image";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { pointsLabel } from "@/lib/questions";
import { attemptsLabel } from "@/lib/students";

type Question = { id: string; type: "test" | "text"; prompt: string; options: string[]; points: number };
type Material = { id: string; filename: string; contentType: string; size: number; kind: "pdf" | "image"; url: string };
type Assignment = { id: string; title: string; subject: string; groupName: string; instructionsText: string; materials: Material[]; dueAt: number | null; maxAttempts: number | null; questions: Question[] };
type Submission = { id: string; score: number; maxScore: number; status: "graded"; attemptNumber: number; maxAttempts: number | null; attemptsRemaining: number | null; answers: Array<{ questionId: string; status: "correct" | "incorrect"; score: number; confidence: number; feedback: string }> };
type AttemptAvailability = { attemptsUsed: number; attemptsRemaining: number | null; maxAttempts: number | null; nextAttempt: number };
type SavedDraft = { resumeToken: string; attemptId: string; studentName: string; studentCode: string; answers: Record<string, string>; currentQuestionIndex: number; updatedAt: number };
type AttemptResponse = AttemptAvailability & { draft: SavedDraft };

const draftStorageKey = (token: string) => `proveryai:draft:${token}`;

export function StudentAssignment({ token }: { token: string }) {
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [started, setStarted] = useState(false);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [studentName, setStudentName] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID());
  const [resumeToken, setResumeToken] = useState("");
  const [availability, setAvailability] = useState<AttemptAvailability | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [savedAndExited, setSavedAndExited] = useState(false);
  const [confirmIncomplete, setConfirmIncomplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const resumeCheckToken = useRef("");
  const [draftStatus, setDraftStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(`/api/public/assignments/${encodeURIComponent(token)}`)
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setAssignment(data.assignment); })
      .catch(error => setMessage(error.message || "Задание не найдено"))
      .finally(() => setLoading(false));
  }, [token]);

  const applyDraft = useCallback((data: AttemptResponse) => {
    if (!assignment) return;
    const restoredAnswers = data.draft.answers ?? {};
    const restoredOptions = Object.fromEntries(assignment.questions.flatMap(question => {
      if (question.type !== "test") return [];
      const selected = question.options.findIndex(option => option === restoredAnswers[question.id]);
      return selected >= 0 ? [[question.id, selected]] : [];
    }));
    setAvailability({ attemptsUsed: data.attemptsUsed, attemptsRemaining: data.attemptsRemaining, maxAttempts: data.maxAttempts, nextAttempt: data.nextAttempt });
    setStudentName(data.draft.studentName);
    setStudentCode(data.draft.studentCode);
    setAttemptId(data.draft.attemptId);
    setResumeToken(data.draft.resumeToken);
    setAnswers(restoredAnswers);
    setSelectedOptions(restoredOptions);
    setCurrentQuestionIndex(Math.max(0, Math.min(data.draft.currentQuestionIndex, Math.max(0, assignment.questions.length - 1))));
    localStorage.setItem(draftStorageKey(token), data.draft.resumeToken);
    setDraftStatus("saved");
    setSavedAndExited(false);
    setConfirmIncomplete(false);
    setStarted(true);
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }, [assignment, token]);

  useEffect(() => {
    if (!assignment || resumeCheckToken.current === token || started || submission) return;
    resumeCheckToken.current = token;
    const savedToken = localStorage.getItem(draftStorageKey(token));
    if (!savedToken) return;
    fetch(`/api/public/assignments/${encodeURIComponent(token)}/attempts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resumeToken: savedToken }),
    }).then(async response => {
      const data = await response.json();
      if (!response.ok) {
        if (data.code === "DRAFT_NOT_FOUND") localStorage.removeItem(draftStorageKey(token));
        return;
      }
      applyDraft(data as AttemptResponse);
    }).catch(() => undefined);
  }, [applyDraft, assignment, started, submission, token]);

  const begin = async () => {
    if (!assignment) return;
    if (studentName.trim().length < 2) { setMessage("Укажите имя и фамилию"); return; }
    if (assignment.maxAttempts !== null && !studentCode.trim()) { setMessage("Введите выданный преподавателем код ученика"); return; }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/public/assignments/${encodeURIComponent(token)}/attempts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentName, studentCode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      applyDraft(data as AttemptResponse);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось начать задание");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!assignment || !started || submission || !resumeToken) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setDraftStatus("saving");
      fetch(`/api/public/assignments/${encodeURIComponent(token)}/attempts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeToken,
          currentQuestionIndex,
          answers: assignment.questions.flatMap(question => (answers[question.id] ?? "").trim() ? [{ questionId: question.id, text: answers[question.id] }] : []),
        }),
        signal: controller.signal,
      }).then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось сохранить черновик");
        setDraftStatus("saved");
      }).catch(error => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setDraftStatus("error");
      });
    }, 450);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [answers, assignment, currentQuestionIndex, resumeToken, started, submission, token]);

  useEffect(() => {
    if (!assignment || !started || submission || !resumeToken) return;
    const saveBeforeLeaving = () => {
      void fetch(`/api/public/assignments/${encodeURIComponent(token)}/attempts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeToken,
          currentQuestionIndex,
          answers: assignment.questions.flatMap(question => (answers[question.id] ?? "").trim() ? [{ questionId: question.id, text: answers[question.id] }] : []),
        }),
        keepalive: true,
      });
    };
    window.addEventListener("pagehide", saveBeforeLeaving);
    return () => window.removeEventListener("pagehide", saveBeforeLeaving);
  }, [answers, assignment, currentQuestionIndex, resumeToken, started, submission, token]);

  const saveAndExit = async () => {
    if (!assignment || !resumeToken) return;
    setBusy(true);
    setMessage("");
    setDraftStatus("saving");
    try {
      const response = await fetch(`/api/public/assignments/${encodeURIComponent(token)}/attempts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeToken,
          currentQuestionIndex,
          answers: assignment.questions.flatMap(question => (answers[question.id] ?? "").trim() ? [{ questionId: question.id, text: answers[question.id] }] : []),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось сохранить работу");
      setDraftStatus("saved");
      setSavedAndExited(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setDraftStatus("error");
      setMessage(error instanceof Error ? error.message : "Не удалось сохранить работу");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (allowIncomplete: boolean) => {
    if (!assignment) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/public/assignments/${encodeURIComponent(token)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentName, studentCode, attemptId, resumeToken, allowIncomplete, answers: assignment.questions.map(question => ({ questionId: question.id, text: answers[question.id] ?? "" })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setSubmission(data.submission);
      localStorage.removeItem(draftStorageKey(token));
      setResumeToken("");
      setDraftStatus("idle");
      setConfirmIncomplete(false);
      setSavedAndExited(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось отправить работу");
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setAnswers({});
    setSelectedOptions({});
    setCurrentQuestionIndex(0);
    setAttemptId(crypto.randomUUID());
    setAvailability({
      attemptsUsed: submission?.attemptNumber ?? availability?.attemptsUsed ?? 0,
      attemptsRemaining: submission?.attemptsRemaining ?? availability?.attemptsRemaining ?? null,
      maxAttempts: submission?.maxAttempts ?? availability?.maxAttempts ?? null,
      nextAttempt: (submission?.attemptNumber ?? availability?.attemptsUsed ?? 0) + 1,
    });
    setSubmission(null);
    setSavedAndExited(false);
    setConfirmIncomplete(false);
    setMessage("");
    setStarted(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => void begin(), 0);
  };

  if (loading) return <StudentShell><div className="student-loading">Загружаем задание…</div></StudentShell>;
  if (!assignment) return <StudentShell><div className="result-screen"><div className="result-review">!</div><h2>Задание недоступно</h2><p>{message}</p></div></StudentShell>;

  if (submission) {
    const canRetake = submission.attemptsRemaining === null || submission.attemptsRemaining > 0;
    return <StudentShell><div className="result-screen"><div className="result-check">✓</div><span>РАБОТА ПРОВЕРЕНА АВТОМАТИЧЕСКИ</span><h2>{submission.score} из {submission.maxScore}</h2><p>Попытка {submission.attemptNumber}{submission.maxAttempts === null ? " · без ограничений" : ` из ${submission.maxAttempts}`}. Итог уже доступен преподавателю.</p><div className="result-details">{submission.answers.map((answer, index) => <div key={answer.questionId}><span>{index + 1}</span><p>{answer.feedback}</p><b className={answer.status}>{answer.status === "correct" ? "Верно" : "Не засчитано"}</b></div>)}</div>{canRetake ? <button type="button" className="student-retake" onClick={restart}>Пройти ещё раз →</button> : <div className="attempts-exhausted">Все разрешённые попытки использованы</div>}</div></StudentShell>;
  }

  if (savedAndExited) {
    const answeredCount = assignment.questions.filter(question => (answers[question.id] ?? "").trim()).length;
    return <StudentShell><div className="result-screen draft-saved-screen"><div className="result-check">✓</div><span>РАБОТА СОХРАНЕНА</span><h2>{answeredCount} из {assignment.questions.length} отвечено</h2><p>Черновик не отправлен преподавателю и не расходует попытку. Откройте эту же ссылку на этом устройстве, чтобы продолжить позже.</p><button type="button" className="student-retake" onClick={() => setSavedAndExited(false)}>Продолжить сейчас →</button></div></StudentShell>;
  }

  if (!started) {
    const totalPoints = assignment.questions.reduce((sum, question) => sum + question.points, 0);
    const hasMaterials = Boolean(assignment.instructionsText || assignment.materials.length);
    return <StudentShell><section className="student-briefing"><span className="assignment-label">{assignment.subject} · {assignment.groupName}</span><h1>{assignment.title}</h1><div className="briefing-summary"><span><b>{assignment.questions.length}</b> вопросов</span><span><b>{totalPoints}</b> баллов максимум</span><span><b>{attemptsLabel(assignment.maxAttempts)}</b></span>{assignment.dueAt && <span><b>до</b> {new Date(assignment.dueAt).toLocaleString("ru-RU")}</span>}</div>{hasMaterials && <div className="briefing-title"><span>i</span><div><strong>Памятка перед тестом</strong><p>Ознакомьтесь с правилами и материалами до начала.</p></div></div>}{assignment.instructionsText && <div className="briefing-text">{assignment.instructionsText}</div>}{assignment.materials.length > 0 && <div className="briefing-materials">{assignment.materials.map(material => material.kind === "image" ? <a className="briefing-image" href={material.url} target="_blank" rel="noreferrer" key={material.id}><Image src={material.url} alt={material.filename} width={900} height={500} unoptimized /><span>{material.filename}</span></a> : <a className="briefing-file" href={material.url} target="_blank" rel="noreferrer" key={material.id}><b>PDF</b><span>{material.filename}<small>{formatBytes(material.size)}</small></span><em>Открыть ↗</em></a>)}</div>}<div className="student-entry"><h2>Кто выполняет задание?</h2><p>{assignment.maxAttempts === null ? "Код необязателен, но помогает преподавателю объединить ваши результаты." : "Для подсчёта попыток используйте свой постоянный код ученика."}</p><div className="student-identity"><label><span className="student-field-title">Имя и фамилия</span><input value={studentName} onChange={event => { setStudentName(event.target.value); setMessage(""); }} placeholder="Например, Анна Петрова" autoComplete="name" /></label><label><span className="student-field-title">Код ученика {assignment.maxAttempts === null && <small>необязательно</small>}</span><input value={studentCode} onChange={event => { setStudentCode(event.target.value); setMessage(""); }} placeholder={assignment.maxAttempts === null ? "Если выдали в классе" : "Обязательное поле"} required={assignment.maxAttempts !== null} /></label></div>{message && <div className="form-error student-form-error">{message}</div>}<button className="student-submit" type="button" onClick={begin} disabled={busy}>{busy ? "Проверяем попытки…" : hasMaterials ? "Я ознакомился(-ась) — начать тест →" : "Начать тест →"}</button></div></section></StudentShell>;
  }

  const currentQuestion = assignment.questions[currentQuestionIndex];
  const answeredCount = assignment.questions.filter(question => (answers[question.id] ?? "").trim()).length;
  const currentAnswerReady = Boolean((answers[currentQuestion?.id] ?? "").trim());
  const unansweredIndexes = assignment.questions.flatMap((question, index) => (answers[question.id] ?? "").trim() ? [] : [index]);
  const unansweredCount = unansweredIndexes.length;
  const isLastQuestion = currentQuestionIndex === assignment.questions.length - 1;
  const moveToQuestion = (index: number) => {
    setCurrentQuestionIndex(Math.max(0, Math.min(index, assignment.questions.length - 1)));
    setMessage("");
    window.requestAnimationFrame(() => document.querySelector(".student-question")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const nextQuestion = () => moveToQuestion(currentQuestionIndex + 1);
  const firstOtherUnanswered = unansweredIndexes.find(index => index !== currentQuestionIndex);
  if (!currentQuestion) return <StudentShell><div className="result-screen"><div className="result-review">!</div><h2>В задании нет вопросов</h2></div></StudentShell>;

  const requestSubmission = () => {
    if (!answeredCount) { setMessage("Ответьте хотя бы на один вопрос"); return; }
    if (unansweredCount) { setConfirmIncomplete(true); return; }
    void submit(false);
  };

  return <StudentShell><form className="student-assignment-form" onSubmit={(event: FormEvent) => { event.preventDefault(); requestSubmission(); }}><div className="student-progress" role="status"><div><strong>Вопрос {currentQuestionIndex + 1} из {assignment.questions.length}</strong><span>Отвечено {answeredCount} · пропущено {unansweredCount} · попытка {availability?.nextAttempt ?? 1}</span></div><i><span style={{ width: `${assignment.questions.length ? answeredCount / assignment.questions.length * 100 : 0}%` }} /></i></div><span className="assignment-label">{assignment.subject} · {assignment.groupName}</span><h1>{assignment.title}</h1><div className="student-questions"><section className="student-question" key={currentQuestion.id}><small>ВОПРОС {currentQuestionIndex + 1} · {currentQuestion.points} {pointsLabel(currentQuestion.points).toUpperCase()}</small><h3>{currentQuestion.prompt}</h3>{currentQuestion.type === "test" ? <div className="answer-options">{currentQuestion.options.map((option, optionIndex) => <label key={`${currentQuestion.id}-${optionIndex}`} className={selectedOptions[currentQuestion.id] === optionIndex ? "chosen" : ""}><input type="radio" name={currentQuestion.id} checked={selectedOptions[currentQuestion.id] === optionIndex} onChange={() => { setSelectedOptions(current => ({ ...current, [currentQuestion.id]: optionIndex })); setAnswers(current => ({ ...current, [currentQuestion.id]: option })); setMessage(""); }} /><span>{String.fromCharCode(65 + optionIndex)}</span>{option}</label>)}</div> : <label className="student-text"><textarea value={answers[currentQuestion.id] ?? ""} onChange={event => { setAnswers(current => ({ ...current, [currentQuestion.id]: event.target.value })); setMessage(""); }} maxLength={2000} placeholder="Напишите короткий ответ своими словами" /><span>{(answers[currentQuestion.id] ?? "").length}/2000</span></label>}</section></div>{message && <div className="form-error student-form-error">{message}</div>}<div className="student-navigation"><button type="button" className="secondary" onClick={() => moveToQuestion(currentQuestionIndex - 1)} disabled={currentQuestionIndex === 0}>← Назад</button>{isLastQuestion ? firstOtherUnanswered !== undefined ? <button type="button" className="student-next" onClick={() => moveToQuestion(firstOtherUnanswered)}>К пропущенным ({unansweredCount}) →</button> : <button type="button" className="student-next" disabled>Последний вопрос</button> : <button type="button" className="student-next" onClick={nextQuestion}>{currentAnswerReady ? "Далее →" : "Пропустить →"}</button>}</div><div className="student-work-actions"><button type="button" className="student-save-exit" onClick={() => void saveAndExit()} disabled={busy}>{busy && draftStatus === "saving" ? "Сохраняем…" : "Сохранить и выйти"}</button><button type="button" className="student-finish" onClick={requestSubmission} disabled={busy}>{busy && draftStatus !== "saving" ? "Отправляем…" : unansweredCount ? "Завершить и отправить" : "Отправить работу"}</button></div><p className={`student-note draft-${draftStatus}`}>{draftStatus === "saving" ? "Сохраняем черновик…" : draftStatus === "error" ? "Не удалось сохранить черновик. Проверьте интернет." : "Черновик сохраняется автоматически — можно вернуться позже."}</p>{confirmIncomplete && <div className="student-confirm-backdrop"><section className="student-confirm" role="dialog" aria-modal="true" aria-labelledby="partial-submit-title"><span>!</span><h2 id="partial-submit-title">Отправить неполную работу?</h2><p>Без ответа осталось: <strong>{unansweredCount}</strong>. Эти вопросы получат 0 баллов. Работа завершится и будет отправлена преподавателю.</p><div><button type="button" className="secondary" onClick={() => setConfirmIncomplete(false)} disabled={busy}>Продолжить отвечать</button><button type="button" className="student-finish" onClick={() => void submit(true)} disabled={busy}>{busy ? "Отправляем…" : "Отправить частично"}</button></div></section></div>}</form></StudentShell>;
}

function StudentShell({ children }: { children: React.ReactNode }) {
  return <main className="student-page"><section className="student-app"><header className="student-brand"><span className="brand-mark">п</span><strong>Проверяй</strong><span className="secure-note">защищённая отправка</span></header>{children}</section></main>;
}

function formatBytes(value: number) {
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(value / 1024))} КБ`;
}
