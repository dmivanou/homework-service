"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type View = "overview" | "assignments" | "review" | "students";
type QuestionType = "test" | "text";
type Task = {
  id: number;
  title: string;
  subject: string;
  group: string;
  due: string;
  type: QuestionType;
  question: string;
  correct: string;
  options: string[];
  submitted: number;
  total: number;
  review: number;
};

const initialTasks: Task[] = [
  { id: 1, title: "Правописание приставок", subject: "Русский язык", group: "7А класс", due: "Сегодня, 18:00", type: "test", question: "В каком слове пишется приставка ПРЕ-?", correct: "преграда", options: ["пришкольный", "преграда", "прибежать"], submitted: 17, total: 25, review: 0 },
  { id: 2, title: "Линейные уравнения", subject: "Алгебра", group: "8Б класс", due: "Завтра, 12:00", type: "text", question: "Решите уравнение: 3x + 6 = 18", correct: "x = 4", options: [], submitted: 23, total: 25, review: 2 },
];

const reviewSeed = [
  { id: 1, name: "Артём С.", task: "Линейные уравнения", question: "Решите уравнение: 3x + 6 = 18", answer: "Получится четыре", expected: "x = 4", confidence: 71 },
  { id: 2, name: "Полина Р.", task: "Правописание приставок", question: "Объясните выбор приставки в слове «преграда»", answer: "Пре-, потому что слово означает препятствие", expected: "Пре- в значении высокой степени или близком к пере-", confidence: 64 },
  { id: 3, name: "Даниил Л.", task: "Линейные уравнения", question: "Решите уравнение: 3x + 6 = 18", answer: "3x = 12, x = 4", expected: "x = 4", confidence: 89 },
];

const NavIcon = ({ children }: { children: React.ReactNode }) => <span className="nav-icon" aria-hidden="true">{children}</span>;

export default function Home() {
  const [view, setView] = useState<View>("overview");
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const [createOpen, setCreateOpen] = useState(false);
  const [studentOpen, setStudentOpen] = useState(false);
  const [activeTask, setActiveTask] = useState<Task>(initialTasks[0]);
  const [reviewItems, setReviewItems] = useState(reviewSeed);
  const [toast, setToast] = useState("");
  const [installEvent, setInstallEvent] = useState<Event | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const saved = localStorage.getItem("proveryai-tasks");
    if (saved) {
      try { setTasks(JSON.parse(saved)); } catch { /* keep demo data */ }
    }
    const onInstall = (event: Event) => { event.preventDefault(); setInstallEvent(event); };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, []);

  useEffect(() => {
    if (toast) { const timer = window.setTimeout(() => setToast(""), 2600); return () => window.clearTimeout(timer); }
  }, [toast]);

  const totalReview = reviewItems.length;
  const allSubmitted = tasks.reduce((sum, task) => sum + task.submitted, 0);

  const openStudent = (task: Task) => { setActiveTask(task); setStudentOpen(true); };
  const saveTasks = (next: Task[]) => { setTasks(next); localStorage.setItem("proveryai-tasks", JSON.stringify(next)); };
  const installApp = async () => {
    if (installEvent) {
      await (installEvent as Event & { prompt: () => Promise<void> }).prompt();
      setInstallEvent(null);
    } else setToast("Откройте меню браузера и выберите «Установить приложение»");
  };

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setView("overview")}><span className="brand-mark">п</span><span>Проверяй</span></button>
        <nav aria-label="Главная навигация">
          <NavButton active={view === "overview"} onClick={() => setView("overview")} icon="⌂" label="Обзор" />
          <NavButton active={view === "assignments"} onClick={() => setView("assignments")} icon="▤" label="Задания" />
          <NavButton active={view === "review"} onClick={() => setView("review")} icon="✓" label="Проверка" badge={totalReview} />
          <NavButton active={view === "students"} onClick={() => setView("students")} icon="♙" label="Ученики" />
        </nav>
        <div className="sidebar-bottom">
          <button className="install-link" onClick={installApp}><NavIcon>↓</NavIcon>Установить PWA</button>
          <div className="profile"><div className="avatar">СП</div><div><strong>Светлана</strong><span>Преподаватель</span></div><button aria-label="Открыть меню">•••</button></div>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div><p className="eyebrow">ЧЕТВЕРГ, 20 АВГУСТА</p><h1>{view === "overview" ? "Добрый день, Светлана!" : view === "assignments" ? "Задания" : view === "review" ? "Проверка ответов" : "Ученики"}</h1></div>
          <div className="top-actions"><button className="icon-button" aria-label="Уведомления">♢<span /></button><button className="primary" onClick={() => setCreateOpen(true)}>＋ Новое задание</button></div>
        </header>

        {view === "overview" && <Overview tasks={tasks} reviewCount={totalReview} onCreate={() => setCreateOpen(true)} onReview={() => setView("review")} onStudent={openStudent} />}
        {view === "assignments" && <Assignments tasks={tasks} onCreate={() => setCreateOpen(true)} onStudent={openStudent} />}
        {view === "review" && <Review items={reviewItems} onResolve={(id, result) => { setReviewItems(items => items.filter(item => item.id !== id)); setToast(result === "correct" ? "Ответ засчитан" : "Отправлено на доработку"); }} />}
        {view === "students" && <Students total={25} submitted={allSubmitted} />}
      </section>

      {createOpen && <CreateTask onClose={() => setCreateOpen(false)} onCreate={(task) => { saveTasks([task, ...tasks]); setCreateOpen(false); setToast("Задание создано — ссылка готова"); setView("assignments"); }} />}
      {studentOpen && <StudentTask task={activeTask} onClose={() => setStudentOpen(false)} onResult={(needsReview) => { if (needsReview) setReviewItems(items => [{ id: Date.now(), name: "Демо-ученик", task: activeTask.title, question: activeTask.question, answer: "Ответ ученика", expected: activeTask.correct, confidence: 58 }, ...items]); }} />}
      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </main>
  );
}

function NavButton({ active, onClick, icon, label, badge }: { active: boolean; onClick: () => void; icon: string; label: string; badge?: number }) {
  return <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}><NavIcon>{icon}</NavIcon>{label}{badge ? <b>{badge}</b> : null}</button>;
}

function Overview({ tasks, reviewCount, onCreate, onReview, onStudent }: { tasks: Task[]; reviewCount: number; onCreate: () => void; onReview: () => void; onStudent: (task: Task) => void }) {
  return <div className="content-grid">
    <div className="main-column">
      <section className="hero-card"><div className="hero-copy"><span className="ai-pill">✦ ПРОВЕРКА С ИИ</span><h2>Верните себе время<br />для самого важного</h2><p>Тесты и короткие ответы проверяются автоматически. Вы смотрите только спорные случаи.</p><button onClick={onCreate}>Создать задание <span>→</span></button></div><div className="hero-visual" aria-hidden="true"><div className="paper paper-back"><span /><span /><span /></div><div className="paper paper-front"><i>✓</i><b>18 / 20</b><small>Отличная работа!</small><span /><span /></div><div className="spark one">✦</div><div className="spark two">✦</div></div></section>
      <TaskSection tasks={tasks.slice(0, 3)} onStudent={onStudent} />
    </div>
    <aside className="right-column">
      <section className="review-card"><div className="review-top"><span>✓</span><div><strong>{reviewCount}</strong><small>ответов ждут вас</small></div></div><p>Система не уверена в оценке. Посмотрите только спорные ответы.</p><button onClick={onReview}>Перейти к проверке <span>→</span></button></section>
      <section className="activity-card"><div className="section-heading compact"><div><h3>Последние ответы</h3></div><button>Все</button></div><Activity initials="МК" name="Маша К." task="Правописание приставок" score="18/20" tone="purple" /><Activity initials="АС" name="Артём С." task="Линейные уравнения" score="на проверке" tone="coral" /><Activity initials="ЕВ" name="Егор В." task="Правописание приставок" score="16/20" tone="blue" /></section>
      <section className="tip"><span>✦</span><div><strong>Быстрый совет</strong><p>Добавьте эталонный ответ — система точнее оценит формулировки ученика.</p></div></section>
    </aside>
  </div>;
}

function TaskSection({ tasks, onStudent }: { tasks: Task[]; onStudent: (task: Task) => void }) {
  return <section className="section-block"><div className="section-heading"><div><h3>Активные задания</h3><p>Нажмите «Ссылка», чтобы открыть экран ученика</p></div></div><div className="task-list">{tasks.map(task => <TaskCard key={task.id} task={task} onStudent={onStudent} />)}</div></section>;
}

function TaskCard({ task, onStudent }: { task: Task; onStudent: (task: Task) => void }) {
  const progress = Math.min(100, Math.round(task.submitted / task.total * 100));
  return <article className="task-card"><div className={`subject-icon ${task.type === "test" ? "lavender" : "mint"}`}>{task.type === "test" ? "ABC" : "Aa"}</div><div className="task-info"><div className="task-title"><h4>{task.title}</h4><span className={`status ${task.review ? "review" : "live"}`}>{task.review ? `${task.review} на проверке` : "Принимает ответы"}</span></div><p>{task.subject} · {task.group} · {task.type === "test" ? "Тест" : "Короткий ответ"}</p><div className="progress-row"><div className="progress"><i style={{ width: `${progress}%` }} /></div><span>{task.submitted} из {task.total} сдали</span></div></div><div className="deadline"><small>СРОК</small><strong>{task.due}</strong></div><button className="share-button" onClick={() => onStudent(task)}>Ссылка ↗</button></article>;
}

function Activity({ initials, name, task, score, tone }: { initials: string; name: string; task: string; score: string; tone: string }) {
  return <div className="activity"><div className={`student ${tone}`}>{initials}</div><div><strong>{name}</strong><p>{task}</p></div><span className={`score ${score.includes("/") ? "good" : "pending"}`}>{score}</span></div>;
}

function Assignments({ tasks, onCreate, onStudent }: { tasks: Task[]; onCreate: () => void; onStudent: (task: Task) => void }) {
  return <div className="page-stack"><section className="stats-row"><Stat value={tasks.length} label="Активных заданий" /><Stat value={tasks.reduce((n, t) => n + t.submitted, 0)} label="Ответов получено" /><Stat value={tasks.reduce((n, t) => n + t.review, 0)} label="Нужна проверка" /></section><section className="section-block large"><div className="section-heading"><div><h3>Все задания</h3><p>Тесты и ответы своими словами</p></div><button className="text-button" onClick={onCreate}>＋ Добавить</button></div><div className="task-list">{tasks.map(task => <TaskCard key={task.id} task={task} onStudent={onStudent} />)}</div></section></div>;
}

function Stat({ value, label }: { value: number; label: string }) { return <div className="stat"><strong>{value}</strong><span>{label}</span></div>; }

function Review({ items, onResolve }: { items: typeof reviewSeed; onResolve: (id: number, result: "correct" | "retry") => void }) {
  if (!items.length) return <div className="empty-state"><div>✓</div><h2>Всё проверено</h2><p>Спорных ответов больше нет. Новые появятся здесь автоматически.</p></div>;
  return <div className="review-layout"><div className="review-list-panel"><div className="review-intro"><span>НУЖНО РЕШЕНИЕ</span><h2>{items.length} спорных {items.length === 1 ? "ответ" : "ответа"}</h2><p>Система показывает только ответы с низкой уверенностью.</p></div>{items.map((item, index) => <article className="review-answer" key={item.id}><div className="answer-meta"><div className="student coral">{item.name.split(" ").map(x => x[0]).join("")}</div><div><strong>{item.name}</strong><span>{item.task}</span></div><em>{item.confidence}% уверенность</em></div><small>ВОПРОС {index + 1}</small><h3>{item.question}</h3><div className="answer-box"><label>Ответ ученика</label><p>{item.answer}</p></div><div className="expected"><span>Эталон:</span> {item.expected}</div><div className="review-actions"><button className="secondary-danger" onClick={() => onResolve(item.id, "retry")}>Вернуть на доработку</button><button className="primary" onClick={() => onResolve(item.id, "correct")}>✓ Засчитать ответ</button></div></article>)}</div><aside className="review-guide"><span>КАК ЭТО РАБОТАЕТ</span><h3>Контроль остаётся у вас</h3><ol><li><b>90–100%</b>Ответ засчитывается автоматически</li><li><b>70–89%</b>Система добавляет пояснение</li><li><b>до 70%</b>Ответ показывается преподавателю</li></ol><p>Порог можно будет настроить для каждого задания.</p></aside></div>;
}

function Students({ total, submitted }: { total: number; submitted: number }) {
  const students = [["МК", "Маша Крылова", "7А", "92%"], ["АС", "Артём Серов", "8Б", "76%"], ["ЕВ", "Егор Волков", "7А", "84%"], ["ПР", "Полина Романова", "8Б", "89%"]];
  return <div className="page-stack"><section className="stats-row"><Stat value={total} label="Учеников" /><Stat value={submitted} label="Всего ответов" /><Stat value={4} label="Активны сегодня" /></section><section className="section-block large"><div className="section-heading"><div><h3>Ученики</h3><p>Присоединяются по ссылке без установки</p></div><button className="text-button">＋ Пригласить</button></div><div className="student-table"><div className="table-head"><span>УЧЕНИК</span><span>КЛАСС</span><span>СРЕДНИЙ РЕЗУЛЬТАТ</span></div>{students.map((s, i) => <div className="student-row" key={s[1]}><div className={`student ${["purple","coral","blue","mint"][i]}`}>{s[0]}</div><strong>{s[1]}</strong><span>{s[2]}</span><b>{s[3]}</b></div>)}</div></section></div>;
}

function CreateTask({ onClose, onCreate }: { onClose: () => void; onCreate: (task: Task) => void }) {
  const [type, setType] = useState<QuestionType>("test");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("Русский язык");
  const [group, setGroup] = useState("7А класс");
  const [question, setQuestion] = useState("");
  const [correct, setCorrect] = useState("");
  const [options, setOptions] = useState(["", "", ""]);
  const valid = title.trim() && question.trim() && correct.trim() && (type === "text" || options.every(Boolean));
  const submit = (event: FormEvent) => { event.preventDefault(); if (!valid) return; onCreate({ id: Date.now(), title, subject, group, due: "Через 3 дня", type, question, correct, options: type === "test" ? options : [], submitted: 0, total: 25, review: 0 }); };
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal create-modal" onMouseDown={e => e.stopPropagation()}><header><div><span className="modal-step">НОВОЕ ЗАДАНИЕ</span><h2>Что будем проверять?</h2></div><button className="close" onClick={onClose} aria-label="Закрыть">×</button></header><form onSubmit={submit}><div className="type-choice"><button type="button" className={type === "test" ? "selected" : ""} onClick={() => setType("test")}><span>ABC</span><strong>Тест</strong><small>Один вариант ответа</small></button><button type="button" className={type === "text" ? "selected" : ""} onClick={() => setType("text")}><span>Aa</span><strong>Своими словами</strong><small>Короткий ответ</small></button></div><div className="form-grid"><label className="wide">Название задания<input value={title} onChange={e => setTitle(e.target.value)} placeholder="Например, Причастный оборот" autoFocus /></label><label>Предмет<select value={subject} onChange={e => setSubject(e.target.value)}><option>Русский язык</option><option>Алгебра</option><option>История</option><option>Биология</option></select></label><label>Класс<select value={group} onChange={e => setGroup(e.target.value)}><option>7А класс</option><option>7Б класс</option><option>8А класс</option><option>8Б класс</option></select></label><label className="wide">Вопрос<textarea value={question} onChange={e => setQuestion(e.target.value)} placeholder="Введите вопрос для ученика" /></label>{type === "test" && <div className="wide options-editor"><label>Варианты ответа</label>{options.map((option, i) => <div key={i}><span>{String.fromCharCode(65 + i)}</span><input value={option} onChange={e => setOptions(options.map((x, index) => index === i ? e.target.value : x))} placeholder={`Вариант ${i + 1}`} /></div>)}</div>}<label className="wide">{type === "test" ? "Правильный вариант (напишите точно как выше)" : "Эталонный короткий ответ"}<input value={correct} onChange={e => setCorrect(e.target.value)} placeholder={type === "test" ? "Например, вариант B" : "Например, x = 4"} /><small className="hint">✦ Система учтёт регистр, пробелы и близкие формулировки.</small></label></div><footer><button type="button" className="secondary" onClick={onClose}>Отмена</button><button className="primary" disabled={!valid}>Создать и получить ссылку →</button></footer></form></section></div>;
}

function StudentTask({ task, onClose, onResult }: { task: Task; onClose: () => void; onResult: (needsReview: boolean) => void }) {
  const [answer, setAnswer] = useState("");
  const [done, setDone] = useState(false);
  const normalized = (value: string) => value.toLowerCase().replace(/[\s.,]/g, "");
  const correct = useMemo(() => normalized(answer) === normalized(task.correct), [answer, task.correct]);
  const submit = (event: FormEvent) => { event.preventDefault(); if (!answer) return; setDone(true); onResult(task.type === "text" && !correct); };
  return <div className="modal-backdrop student-bg" onMouseDown={onClose}><section className="student-phone" onMouseDown={e => e.stopPropagation()}><div className="student-brand"><span className="brand-mark">п</span><strong>Проверяй</strong><button onClick={onClose}>×</button></div>{!done ? <form onSubmit={submit}><div className="student-progress"><i /><span>1 из 1</span></div><span className="assignment-label">{task.subject} · {task.group}</span><h2>{task.title}</h2><div className="student-question"><small>ВОПРОС 1</small><h3>{task.question}</h3>{task.type === "test" ? <div className="answer-options">{task.options.map((option, i) => <label key={option} className={answer === option ? "chosen" : ""}><input type="radio" name="answer" value={option} onChange={() => setAnswer(option)} /><span>{String.fromCharCode(65 + i)}</span>{option}</label>)}</div> : <label className="student-text"><textarea value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Напишите короткий ответ своими словами" /><span>{answer.length}/300</span></label>}</div><button className="student-submit" disabled={!answer}>Отправить ответ →</button><p className="student-note">Ответ увидит преподаватель. Спорная оценка не выставляется автоматически.</p></form> : <div className="result-screen"><div className={correct ? "result-check" : "result-review"}>{correct ? "✓" : "…"}</div><span>{correct ? "ОТВЕТ ПРИНЯТ" : "ОТВЕТ НА ПРОВЕРКЕ"}</span><h2>{correct ? "Всё верно!" : "Нужно мнение преподавателя"}</h2><p>{correct ? `Эталонный ответ: ${task.correct}` : "Формулировка отличается от эталона. Преподаватель получит только этот спорный ответ."}</p><button onClick={onClose}>Готово</button></div>}</section></div>;
}
