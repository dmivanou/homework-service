import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(new Request("http://localhost/", { headers: { accept: "text/html" } }), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
}

test("server-renders the authenticated application shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>Проверяй — проверка домашних заданий<\/title>/i);
  assert.match(html, /Загружаем рабочее пространство/);
  assert.match(html, /manifest\.webmanifest/);
  assert.doesNotMatch(html, /codex-preview|SkeletonPreview/);
});

test("ships an installable PWA shell", async () => {
  const [manifestText, serviceWorker] = await Promise.all([
    readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"),
    readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
  ]);
  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.name, "Проверяй — домашние задания");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.icons.length, 2);
  assert.match(serviceWorker, /caches\.open/);
  await access(new URL("../public/icon-192.png", import.meta.url));
  await access(new URL("../public/icon-512.png", import.meta.url));
  await access(new URL("../public/pdf.min.mjs", import.meta.url));
  await access(new URL("../public/pdf.worker.min.mjs", import.meta.url));
  await access(new URL("../public/og.png", import.meta.url));
  await assert.rejects(access(new URL("../app/_sites-preview/SkeletonPreview.tsx", root)));
});

test("includes the durable D1 schema", async () => {
  const migrationDir = new URL("../drizzle/", import.meta.url);
  const migrationNames = (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort();
  const migration = (await Promise.all(migrationNames.map((name) => readFile(new URL(name, migrationDir), "utf8")))).join("\n");
  for (const table of ["teachers", "teacher_invites", "password_reset_tokens", "sessions", "auth_attempts", "assignments", "assignment_materials", "questions", "submissions", "answers", "submission_drafts"]) {
    assert.ok(migration.includes("CREATE TABLE `" + table + "`"));
  }
  assert.match(migration, /idx_assignments_public_token/);
  assert.match(migration, /instructions_text/);
  assert.match(migration, /idx_assignment_materials_assignment_order/);
  assert.match(migration, /PRAGMA optimize/);
});

test("includes shared workspace, universal PDF and student selection safeguards", async () => {
  const [assignmentRoute, detailRoute, studentUi, teacherUi, pdfImport, config] = await Promise.all([
    readFile(new URL("../app/api/assignments/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/assignments/[id]/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/StudentAssignment.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/pdf-import.ts", import.meta.url), "utf8"),
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(assignmentRoute, /WHERE a\.teacher_id = \?/);
  assert.doesNotMatch(detailRoute, /WHERE id = \? AND teacher_id = \?/);
  assert.match(studentUi, /selectedOptions\[currentQuestion\.id\] === optionIndex/);
  assert.match(studentUi, /Памятка перед тестом/);
  assert.match(teacherUi, /Ответ пропущен — укажите вручную/);
  assert.match(teacherUi, /Выберите правильный вариант/);
  assert.match(teacherUi, /disabled=\{!importedQuestionFieldsValid\(question\)\}/);
  assert.match(teacherUi, /import-review-worklist/);
  assert.match(pdfImport, /parseGenericPair/);
  assert.match(pdfImport, /повторяющихся вариантов удалено автоматически/);
  assert.match(config, /"binding": "MATERIALS"/);
});
