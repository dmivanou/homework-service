import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("keeps teacher cards and large assignments usable on narrow mobile screens", async () => {
  const [css, page, studentUi] = await Promise.all([
    readFile(new URL("app/globals.css", root), "utf8"),
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/components/StudentAssignment.tsx", root), "utf8"),
  ]);

  assert.match(css, /grid-template-areas:"count info" "actions actions"/);
  assert.match(css, /\.task-actions\{grid-area:actions;display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.task-actions button\{[^}]*min-height:44px/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.match(css, /\.student-page\{display:flex;[^}]*justify-content:center/);
  assert.match(css, /\.student-app\{width:100%;max-width:620px/);
  assert.doesNotMatch(css, /100vw/);
  assert.match(page, /<span className="task-name">\{assignment\.title\}<\/span>/);
  assert.match(page, /CloseAssignmentModal/);
  assert.match(page, /const DETAIL_PAGE_SIZE = 10/);
  assert.match(page, /AssignmentQuestionPages/);
  assert.match(studentUi, /const currentQuestion = assignment\.questions\[currentQuestionIndex\]/);
  assert.match(studentUi, /className="student-navigation"/);
  assert.match(studentUi, /Отвечено \{answeredCount\}/);
  assert.equal((studentUi.match(/className="student-field-title"/g) ?? []).length, 2);
  assert.match(css, /\.student-field-title\{display:flex;[^}]*align-items:baseline;[^}]*justify-content:space-between/);
  assert.match(page, /Удалить ученика/u);
  assert.match(page, /Задания и работы других учеников сохранятся/u);
  assert.match(css, /\.student-detail-modal>footer\{display:grid;grid-template-columns:1fr 1fr/);
});

test("keeps the service worker registration and cache versions aligned", async () => {
  const [page, serviceWorker] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("public/sw.js", root), "utf8"),
  ]);
  const registrationVersion = page.match(/register\("\/sw\.js\?v=(\d+)"/i)?.[1];
  const cacheVersion = serviceWorker.match(/proveryai-v(\d+)/i)?.[1];

  assert.ok(registrationVersion, "service worker registration version is missing");
  assert.ok(cacheVersion, "service worker cache version is missing");
  assert.equal(registrationVersion, cacheVersion);
});

test("explains connection failures on the teacher login screen", async () => {
  const page = await readFile(new URL("app/page.tsx", root), "utf8");

  assert.match(page, /credentials: "same-origin"/);
  assert.match(page, /cache: "no-store"/);
  assert.match(page, /Нет подключения к интернету\. Проверьте сеть и повторите вход\./u);
  assert.match(page, /Не удалось связаться с сервером\. Подождите несколько секунд и повторите вход\./u);
  assert.match(page, /Повторить вход →/u);
  assert.match(page, /role="alert" aria-live="polite"/);
  assert.doesNotMatch(page, /setMessage\(error instanceof Error \? error\.message : "Не удалось войти"\)/);
});
