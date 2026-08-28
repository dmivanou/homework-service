import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { gradeSubmittedAnswer } from "../lib/grading.ts";

const root = new URL("../", import.meta.url);

test("grades an explicitly unanswered question as a visible zero", () => {
  assert.deepEqual(
    gradeSubmittedAnswer({ type: "test", answer: "   ", correctAnswer: "B", points: 2 }),
    { status: "incorrect", score: 0, confidence: 100, feedback: "Ответ не дан." },
  );
  assert.deepEqual(
    gradeSubmittedAnswer({ type: "test", answer: "B", correctAnswer: "B", points: 2 }),
    { status: "correct", score: 2, confidence: 100, feedback: "Ответ совпадает с эталоном." },
  );
});

test("partial submission stays explicit, validated and server graded", async () => {
  const route = await readFile(new URL("app/api/public/assignments/[token]/submit/route.ts", root), "utf8");

  assert.match(route, /allowIncomplete\?: boolean/u);
  assert.match(route, /body\?\.allowIncomplete === true/u);
  assert.match(route, /if \(!answeredCount\) return error\("Ответьте хотя бы на один вопрос"\)/u);
  assert.match(route, /!allowIncomplete && \(submittedAnswers\.length !== questions\.results\.length \|\| answeredCount !== questions\.results\.length\)/u);
  assert.match(route, /gradeSubmittedAnswer/u);
  assert.match(route, /questions\.results\.map\(question =>/u, "every question, including a skipped one, must receive an answer row");
  assert.match(route, /DELETE FROM submission_drafts/u);
  assert.match(route, /sameOrigin\(request\)/u);
});

test("student can explicitly save, resume or confirm a partial final submission", async () => {
  const [studentUi, css] = await Promise.all([
    readFile(new URL("app/components/StudentAssignment.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
  ]);

  assert.match(studentUi, /Сохранить и выйти/u);
  assert.match(studentUi, /РАБОТА СОХРАНЕНА/u);
  assert.match(studentUi, /Завершить и отправить/u);
  assert.match(studentUi, /Отправить неполную работу\?/u);
  assert.match(studentUi, /allowIncomplete/u);
  assert.match(studentUi, /void submit\(true\)/u);
  assert.match(studentUi, /Черновик не отправлен преподавателю и не расходует попытку/u);
  assert.match(css, /\.student-work-actions\{display:grid;grid-template-columns:1fr 1fr/u);
  assert.match(css, /@media\(max-width:760px\)\{\.student-work-actions\{grid-template-columns:1fr\}/u);
});

test("all unresolved imported questions open in one review worklist", async () => {
  const [teacherUi, css] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
  ]);

  assert.match(teacherUi, /import-review-worklist/u);
  assert.match(teacherUi, /Можно указать ответы или исключить спорные вопросы/u);
  assert.match(teacherUi, /reviewQuestions\.map/u);
  assert.match(teacherUi, /importedQuestionFieldsValid/u);
  assert.match(teacherUi, /onResolveQuestion/u);
  assert.match(teacherUi, /Ответ указан/u);
  assert.match(css, /\.import-review-worklist\{display:flex;flex-direction:column/u);
  assert.match(css, /\.review-question-card/u);
});

test("teacher can reversibly exclude recognized or unresolved PDF questions", async () => {
  const [teacherUi, css] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
  ]);

  assert.match(teacherUi, /excludedQuestionIndexes/u);
  assert.match(teacherUi, /pdfPairs\.flatMap\(includedPairQuestions\)/u);
  assert.match(teacherUi, /Исключить все/u);
  assert.match(teacherUi, /className="preview-exclude"/u);
  assert.match(teacherUi, /Не войдут в задание/u);
  assert.match(teacherUi, /Вернуть все вопросы/u);
  assert.match(css, /\.import-success>span\{flex:0 0 30px;min-width:30px;aspect-ratio:1\}/u);
  assert.match(css, /\.preview-question-actions \.preview-exclude/u);
  assert.match(css, /\.import-excluded/u);
});
