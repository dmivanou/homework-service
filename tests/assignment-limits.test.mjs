import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("assignment creation rejects oversized imports instead of silently truncating them", async () => {
  const source = await readFile(new URL("../app/api/assignments/route.ts", import.meta.url), "utf8");

  assert.match(source, /const MAX_ASSIGNMENT_QUESTIONS = 1000/);
  assert.match(source, /questionInputs\.length > MAX_ASSIGNMENT_QUESTIONS/);
  assert.doesNotMatch(source, /body\.questions\.slice\(0,\s*MAX_ASSIGNMENT_QUESTIONS\)/);
  assert.doesNotMatch(source, /body\.questions\.slice\(0,\s*1000\)/);
});

test("assignment creation accepts at most 32 test options without silently slicing them", async () => {
  const source = await readFile(new URL("../app/api/assignments/route.ts", import.meta.url), "utf8");

  assert.match(source, /const MAX_QUESTION_OPTIONS = 32/);
  assert.match(source, /question\.options\.length > MAX_QUESTION_OPTIONS/);
  assert.doesNotMatch(source, /\.slice\(0,\s*MAX_QUESTION_OPTIONS\)/);
  assert.doesNotMatch(source, /\.slice\(0,\s*32\)/);
});

test("PDF import UI mirrors the server limit and explains answer matching", async () => {
  const source = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(source, /const MAX_IMPORTED_QUESTIONS = 1000/);
  assert.match(source, /Выбранный вариант должен точно совпадать с одним из вариантов/);
  assert.match(source, /Для короткого ответа система не учитывает регистр, пробелы и знаки препинания/);
});
