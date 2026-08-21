"use client";

import Image from "next/image";
import { FormEvent, useEffect, useState } from "react";
import { pointsLabel } from "@/lib/questions";
import { attemptsLabel } from "@/lib/students";

type Question = { id: string; type: "test" | "text"; prompt: string; options: string[]; points: number };
type Material = { id: string; filename: string; contentType: string; size: number; kind: "pdf" | "image"; url: string };
type Assignment = { id: string; title: string; subject: string; groupName: string; instructionsText: string; materials: Material[]; dueAt: number | null; maxAttempts: number | null; questions: Question[] };
type Submission = { id: string; score: number; maxScore: number; status: "graded"; attemptNumber: number; maxAttempts: number | null; attemptsRemaining: number | null; answers: Array<{ questionId: string; status: "correct" | "incorrect"; score: number; confidence: number; feedback: string }> };
type AttemptAvailability = { attemptsUsed: number; attemptsRemaining: number | null; maxAttempts: number | null; nextAttempt: number };

export function StudentAssignment({ token }: { token: string }) {
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [started, setStarted] = useState(false);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [studentName, setStudentName] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID());
  const [availability, setAvailability] = useState<AttemptAvailability | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(`/api/public/assignments/${encodeURIComponent(token)}`)
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setAssignment(data.assignment); })
      .catch(error => setMessage(error.message || "Задание не найдено"))
      .finally(() => setLoading(false));
  }, [token]);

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
      setAvailability(data);
      setStarted(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось начать задание");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!assignment) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/public/assignments/${encodeURIComponent(token)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentName, studentCode, attemptId, answers: assignment.questions.map(question => ({ questionId: question.id, text: answers[question.id] ?? "" })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setSubmission(data.submission);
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
    setMessage("");
    setStarted(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (loading) return <StudentShell><div className="student-loading">Загружаем задание…</div></StudentShell>;
  if (!assignment) return <StudentShell><div className="result-screen"><div className="result-review">!</div><h2>Задание недоступно</h2><p>{message}</p></div></StudentShell>;

  if (submission) {
    const canRetake = submission.attemptsRemaining === null || submission.attemptsRemaining > 0;
    return <StudentShell><div className="result-screen"><div className="result-check">✓</div><span>РАБОТА ПРОВЕРЕНА АВТОМАТИЧЕСКИ</span><h2>{submission.score} из {submission.maxScore}</h2><p>Попытка {submission.attemptNumber}{submission.maxAttempts === null ? " · без ограничений" : ` из ${submission.maxAttempts}`}. Итог уже доступен преподавателю.</p><div className="result-details">{submission.answers.map((answer, index) => <div key={answer.questionId}><span>{index + 1}</span><p>{answer.feedback}</p><b className={answer.status}>{answer.status === "correct" ? "Верно" : "Не засчитано"}</b></div>)}</div>{canRetake ? <button type="button" className="student-retake" onClick={restart}>Пройти ещё раз →</button> : <div className="attempts-exhausted">Все разрешённые попытки использованы</div>}</div></StudentShell>;
  }

  if (!started) {
    const totalPoints = assignment.questions.reduce((sum, question) => sum + question.points, 0);
    const hasMaterials = Boolean(assignment.instructionsText || assignment.materials.length);
    return <StudentShell><section className="student-briefing"><span className="assignment-label">{assignment.subject} · {assignment.groupName}</span><h1>{assignment.title}</h1><div className="briefing-summary"><span><b>{assignment.questions.length}</b> вопросов</span><span><b>{totalPoints}</b> баллов максимум</span><span><b>{attemptsLabel(assignment.maxAttempts)}</b></span>{assignment.dueAt && <span><b>до</b> {new Date(assignment.dueAt).toLocaleString("ru-RU")}</span>}</div>{hasMaterials && <div className="briefing-title"><span>i</span><div><strong>Памятка перед тестом</strong><p>Ознакомьтесь с правилами и материалами до начала.</p></div></div>}{assignment.instructionsText && <div className="briefing-text">{assignment.instructionsText}</div>}{assignment.materials.length > 0 && <div className="briefing-materials">{assignment.materials.map(material => material.kind === "image" ? <a className="briefing-image" href={material.url} target="_blank" rel="noreferrer" key={material.id}><Image src={material.url} alt={material.filename} width={900} height={500} unoptimized /><span>{material.filename}</span></a> : <a className="briefing-file" href={material.url} target="_blank" rel="noreferrer" key={material.id}><b>PDF</b><span>{material.filename}<small>{formatBytes(material.size)}</small></span><em>Открыть ↗</em></a>)}</div>}<div className="student-entry"><h2>Кто выполняет задание?</h2><p>{assignment.maxAttempts === null ? "Код необязателен, но помогает преподавателю объединить ваши результаты." : "Для подсчёта попыток используйте свой постоянный код ученика."}</p><div className="student-identity"><label><span className="student-field-title">Имя и фамилия</span><input value={studentName} onChange={event => { setStudentName(event.target.value); setMessage(""); }} placeholder="Например, Анна Петрова" autoComplete="name" /></label><label><span className="student-field-title">Код ученика {assignment.maxAttempts === null && <small>необязательно</small>}</span><input value={studentCode} onChange={event => { setStudentCode(event.target.value); setMessage(""); }} placeholder={assignment.maxAttempts === null ? "Если выдали в классе" : "Обязательное поле"} required={assignment.maxAttempts !== null} /></label></div>{message && <div className="form-error student-form-error">{message}</div>}<button className="student-submit" type="button" onClick={begin} disabled={busy}>{busy ? "Проверяем попытки…" : hasMaterials ? "Я ознакомился(-ась) — начать тест →" : "Начать тест →"}</button></div></section></StudentShell>;
  }

  const currentQuestion = assignment.questions[currentQuestionIndex];
  const answeredCount = assignment.questions.filter(question => (answers[question.id] ?? "").trim()).length;
  const currentAnswerReady = Boolean((answers[currentQuestion?.id] ?? "").trim());
  const isLastQuestion = currentQuestionIndex === assignment.questions.length - 1;
  const moveToQuestion = (index: number) => {
    setCurrentQuestionIndex(Math.max(0, Math.min(index, assignment.questions.length - 1)));
    setMessage("");
    window.requestAnimationFrame(() => document.querySelector(".student-question")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const nextQuestion = () => {
    if (!currentAnswerReady) { setMessage("Ответьте на текущий вопрос"); return; }
    moveToQuestion(currentQuestionIndex + 1);
  };
  if (!currentQuestion) return <StudentShell><div className="result-screen"><div className="result-review">!</div><h2>В задании нет вопросов</h2></div></StudentShell>;

  return <StudentShell><form className="student-assignment-form" onSubmit={submit}><div className="student-progress" role="status"><div><strong>Вопрос {currentQuestionIndex + 1} из {assignment.questions.length}</strong><span>Отвечено {answeredCount} · попытка {availability?.nextAttempt ?? 1}</span></div><i><span style={{ width: `${assignment.questions.length ? answeredCount / assignment.questions.length * 100 : 0}%` }} /></i></div><span className="assignment-label">{assignment.subject} · {assignment.groupName}</span><h1>{assignment.title}</h1><div className="student-questions"><section className="student-question" key={currentQuestion.id}><small>ВОПРОС {currentQuestionIndex + 1} · {currentQuestion.points} {pointsLabel(currentQuestion.points).toUpperCase()}</small><h3>{currentQuestion.prompt}</h3>{currentQuestion.type === "test" ? <div className="answer-options">{currentQuestion.options.map((option, optionIndex) => <label key={`${currentQuestion.id}-${optionIndex}`} className={selectedOptions[currentQuestion.id] === optionIndex ? "chosen" : ""}><input type="radio" name={currentQuestion.id} checked={selectedOptions[currentQuestion.id] === optionIndex} onChange={() => { setSelectedOptions(current => ({ ...current, [currentQuestion.id]: optionIndex })); setAnswers(current => ({ ...current, [currentQuestion.id]: option })); setMessage(""); }} /><span>{String.fromCharCode(65 + optionIndex)}</span>{option}</label>)}</div> : <label className="student-text"><textarea value={answers[currentQuestion.id] ?? ""} onChange={event => { setAnswers(current => ({ ...current, [currentQuestion.id]: event.target.value })); setMessage(""); }} maxLength={2000} placeholder="Напишите короткий ответ своими словами" /><span>{(answers[currentQuestion.id] ?? "").length}/2000</span></label>}</section></div>{message && <div className="form-error student-form-error">{message}</div>}<div className="student-navigation"><button type="button" className="secondary" onClick={() => moveToQuestion(currentQuestionIndex - 1)} disabled={currentQuestionIndex === 0}>← Назад</button>{isLastQuestion ? <button className="student-submit" disabled={busy || assignment.questions.some(question => !(answers[question.id] ?? "").trim())}>{busy ? "Отправляем…" : "Отправить работу →"}</button> : <button type="button" className="student-next" onClick={nextQuestion} disabled={!currentAnswerReady}>Далее →</button>}</div><p className="student-note">Ответы сохраняются в общей базе и доступны преподавателям.</p></form></StudentShell>;
}

function StudentShell({ children }: { children: React.ReactNode }) {
  return <main className="student-page"><section className="student-app"><header className="student-brand"><span className="brand-mark">п</span><strong>Проверяй</strong><span className="secure-note">защищённая отправка</span></header>{children}</section></main>;
}

function formatBytes(value: number) {
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(value / 1024))} КБ`;
}
