import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  attemptsLabel,
  scorePercent,
  studentIdentity,
  validStudentIdentity,
} from "../lib/students.ts";
import { hashResumeToken, newResumeToken, validResumeToken } from "../lib/drafts.ts";

const root = new URL("../", import.meta.url);
const migrationRoot = new URL("drizzle/", root);

async function migrationFiles() {
  return (await readdir(migrationRoot))
    .filter(name => /^\d{4}_.+\.sql$/u.test(name))
    .sort();
}

async function applyMigration(database, name) {
  database.exec(await readFile(new URL(name, migrationRoot), "utf8"));
}

function insertLegacySubmission(database, {
  id,
  studentName,
  studentCode = null,
  submittedAt,
}) {
  database.prepare(`
    INSERT INTO submissions
      (id, assignment_id, student_name, student_code, score, max_score, status, submitted_at)
    VALUES (?, 'assignment-legacy', ?, ?, 1, 2, 'graded', ?)
  `).run(id, studentName, studentCode, submittedAt);
}

function insertCurrentSubmission(database, {
  id,
  studentKey,
  attemptNumber,
  idempotencyKey,
}) {
  database.prepare(`
    INSERT INTO submissions
      (id, assignment_id, student_name, student_code, student_key, attempt_number,
       idempotency_key, score, max_score, status, submitted_at)
    VALUES (?, 'assignment-legacy', 'Test Student', 'test-code', ?, ?, ?, 1, 2, 'graded', ?)
  `).run(id, studentKey, attemptNumber, idempotencyKey, 1_000 + attemptNumber);
}

test("normalizes stable student identities and formats attempt statistics", () => {
  assert.equal(
    studentIdentity("  СВЕТА   ПОДЫМАКО  ", null),
    "name:света подымако",
  );
  assert.equal(
    studentIdentity("Name is ignored for a coded student", "  Ａ-０１  "),
    "code:a-01",
  );
  assert.equal(
    studentIdentity("Another Name", "a-01"),
    "code:a-01",
    "the permanent code, rather than the display name, must join attempts",
  );
  assert.notEqual(
    studentIdentity("Света Подымако", null),
    studentIdentity("Света Подымако", "sveta"),
  );

  assert.equal(validStudentIdentity("code:42"), true);
  assert.equal(validStudentIdentity("name:анна"), true);
  assert.equal(validStudentIdentity("code:x"), true);
  assert.equal(validStudentIdentity("code:"), false);
  assert.equal(validStudentIdentity("student:42"), false);
  assert.equal(validStudentIdentity(`code:${"x".repeat(176)}`), false);

  assert.equal(scorePercent(7, 8), 88);
  assert.equal(scorePercent(3, 0), 0);
  assert.equal(attemptsLabel(null), "Без ограничений");
  assert.equal(attemptsLabel(1), "1 попытка");
  assert.equal(attemptsLabel(2), "2 попытки");
  assert.equal(attemptsLabel(5), "5 попыток");
});

test("creates opaque resume tokens and stores only stable hashes", async () => {
  const token = newResumeToken();
  assert.equal(validResumeToken(token), true);
  assert.equal(validResumeToken("too-short"), false);
  assert.equal(validResumeToken(`${token}00`), false);
  const hash = await hashResumeToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/u);
  assert.notEqual(hash, token);
  assert.equal(await hashResumeToken(token), hash);
});

test("persists one resumable draft per assignment and student without consuming an attempt", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");

  try {
    for (const name of await migrationFiles()) await applyMigration(database, name);
    database.prepare(`
      INSERT INTO teachers (id, email, name, password_hash, password_salt, created_at, role)
      VALUES ('teacher-draft', 'draft@example.test', 'Draft Teacher', 'hash', 'salt', 1, 'teacher')
    `).run();
    database.prepare(`
      INSERT INTO assignments
        (id, teacher_id, public_token, title, subject, group_name, due_at, status, created_at, instructions_text)
      VALUES ('assignment-draft', 'teacher-draft', 'draft-token', 'Draft task', 'English', 'A1', NULL, 'active', 1, '')
    `).run();
    const resumeTokenHash = await hashResumeToken(newResumeToken());
    database.prepare(`
      INSERT INTO submission_drafts
        (id, assignment_id, student_name, student_code, student_key, attempt_id,
         resume_token_hash, answers_json, current_question_index, created_at, updated_at)
      VALUES ('draft-1', 'assignment-draft', 'Test Student', 'student-1', 'code:student-1',
        'attempt-1', ?, '{"question-1":"B"}', 4, 10, 20)
    `).run(resumeTokenHash);

    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM submissions").get().count, 0);
    assert.deepEqual(
      { ...database.prepare("SELECT answers_json AS answers, current_question_index AS currentIndex FROM submission_drafts").get() },
      { answers: '{"question-1":"B"}', currentIndex: 4 },
    );
    assert.throws(
      () => database.prepare(`
        INSERT INTO submission_drafts
          (id, assignment_id, student_name, student_code, student_key, attempt_id,
           resume_token_hash, answers_json, current_question_index, created_at, updated_at)
        VALUES ('draft-duplicate', 'assignment-draft', 'Renamed Student', 'student-1', 'code:student-1',
          'attempt-2', 'another-hash', '{}', 0, 30, 30)
      `).run(),
      /UNIQUE constraint failed: submission_drafts\.assignment_id, submission_drafts\.student_key/u,
    );

    const indexes = new Set(
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name),
    );
    assert.ok(indexes.has("idx_submission_drafts_assignment_student"));
    assert.ok(indexes.has("idx_submission_drafts_resume_token"));
    assert.ok(indexes.has("idx_submission_drafts_updated_at"));

    database.prepare("DELETE FROM assignments WHERE id = 'assignment-draft'").run();
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM submission_drafts").get().count, 0);
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    database.close();
  }
});

test("deletes only the selected student's answers, attempts and drafts", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");

  try {
    for (const name of await migrationFiles()) await applyMigration(database, name);
    database.exec(`
      INSERT INTO teachers (id, email, name, password_hash, password_salt, created_at, role)
      VALUES ('teacher-delete', 'delete@example.test', 'Delete Teacher', 'hash', 'salt', 1, 'teacher');
      INSERT INTO assignments
        (id, teacher_id, public_token, title, subject, group_name, due_at, status, created_at, instructions_text)
      VALUES ('assignment-delete', 'teacher-delete', 'delete-token', 'Delete task', 'English', 'A1', NULL, 'active', 1, '');
      INSERT INTO questions
        (id, assignment_id, sort_order, type, prompt, correct_answer, options_json, accepted_answers_json, points)
      VALUES ('question-delete', 'assignment-delete', 0, 'test', 'Pick one', 'B', '["A","B"]', '[]', 1);
      INSERT INTO submissions
        (id, assignment_id, student_name, student_code, student_key, attempt_number, idempotency_key,
         score, max_score, status, submitted_at)
      VALUES
        ('submission-delete', 'assignment-delete', 'Delete Me', 'delete-me', 'code:delete-me', 1,
         'request-delete', 1, 1, 'graded', 10),
        ('submission-keep', 'assignment-delete', 'Keep Me', 'keep-me', 'code:keep-me', 1,
         'request-keep', 1, 1, 'graded', 11);
      INSERT INTO answers
        (id, submission_id, question_id, answer_text, score, confidence, status, feedback)
      VALUES
        ('answer-delete', 'submission-delete', 'question-delete', 'B', 1, 100, 'correct', 'OK'),
        ('answer-keep', 'submission-keep', 'question-delete', 'B', 1, 100, 'correct', 'OK');
      INSERT INTO submission_drafts
        (id, assignment_id, student_name, student_code, student_key, attempt_id, resume_token_hash,
         answers_json, current_question_index, created_at, updated_at)
      VALUES
        ('draft-delete', 'assignment-delete', 'Delete Me', 'delete-me', 'code:delete-me', 'attempt-delete',
         'hash-delete', '{}', 0, 10, 10),
        ('draft-keep', 'assignment-delete', 'Keep Me', 'keep-me', 'code:keep-me', 'attempt-keep',
         'hash-keep', '{}', 0, 11, 11);
    `);

    const studentKey = "code:delete-me";
    database.prepare("DELETE FROM answers WHERE submission_id IN (SELECT id FROM submissions WHERE student_key = ?)").run(studentKey);
    database.prepare("DELETE FROM submissions WHERE student_key = ?").run(studentKey);
    database.prepare("DELETE FROM submission_drafts WHERE student_key = ?").run(studentKey);

    assert.deepEqual(database.prepare("SELECT id FROM submissions ORDER BY id").all().map(row => row.id), ["submission-keep"]);
    assert.deepEqual(database.prepare("SELECT id FROM answers ORDER BY id").all().map(row => row.id), ["answer-keep"]);
    assert.deepEqual(database.prepare("SELECT id FROM submission_drafts ORDER BY id").all().map(row => row.id), ["draft-keep"]);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM assignments").get().count, 1);
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    database.close();
  }
});

test("migrates legacy submissions without data loss and enforces attempt invariants", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");

  try {
    const migrations = await migrationFiles();
    assert.ok(migrations.includes("0005_amazing_naoko.sql"), "attempt migration is missing");
    for (const name of migrations.filter(name => name < "0005_")) await applyMigration(database, name);

    database.prepare(`
      INSERT INTO teachers (id, email, name, password_hash, password_salt, created_at, role)
      VALUES ('teacher-1', 'teacher@example.test', 'Teacher', 'hash', 'salt', 1, 'teacher')
    `).run();
    database.prepare(`
      INSERT INTO assignments
        (id, teacher_id, public_token, title, subject, group_name, due_at, status,
         created_at, instructions_text)
      VALUES
        ('assignment-legacy', 'teacher-1', 'legacy-token', 'Legacy task', 'English',
         'A1', NULL, 'active', 1, '')
    `).run();
    database.prepare(`
      INSERT INTO questions
        (id, assignment_id, sort_order, type, prompt, correct_answer, options_json,
         accepted_answers_json, points)
      VALUES ('question-1', 'assignment-legacy', 0, 'test', 'Pick one', 'B',
        '["A","B"]', '[]', 1)
    `).run();

    // Insert out of chronological order to ensure the backfill uses submitted_at,
    // not row insertion order. Whitespace and ASCII case must collapse to one key.
    insertLegacySubmission(database, {
      id: "submission-later",
      studentName: "Updated display name",
      studentCode: "st-42",
      submittedAt: 200,
    });
    insertLegacySubmission(database, {
      id: "submission-earlier",
      studentName: "Legacy display name",
      studentCode: "  ST-42  ",
      submittedAt: 100,
    });
    insertLegacySubmission(database, {
      id: "submission-name-only",
      studentName: "  Alex Smith  ",
      submittedAt: 150,
    });
    insertLegacySubmission(database, {
      id: "submission-cyrillic-earlier",
      studentName: "Светлана",
      studentCode: "  КОД-1  ",
      submittedAt: 110,
    });
    insertLegacySubmission(database, {
      id: "submission-cyrillic-later",
      studentName: "Светлана Подымако",
      studentCode: "код-1",
      submittedAt: 210,
    });
    insertLegacySubmission(database, {
      id: "submission-cyrillic-name",
      studentName: "  АННА   ИВАНОВА  ",
      submittedAt: 160,
    });
    database.prepare(`
      INSERT INTO answers
        (id, submission_id, question_id, answer_text, score, confidence, status, feedback)
      VALUES ('answer-1', 'submission-earlier', 'question-1', 'B', 1, 100, 'correct', 'OK')
    `).run();

    await applyMigration(database, "0005_amazing_naoko.sql");

    assert.deepEqual(
      database.prepare(`
        SELECT id, student_key AS studentKey, attempt_number AS attemptNumber
        FROM submissions ORDER BY submitted_at, id
      `).all().map(row => ({ ...row })),
      [
        { id: "submission-earlier", studentKey: "code:st-42", attemptNumber: 1 },
        { id: "submission-cyrillic-earlier", studentKey: "code:код-1", attemptNumber: 1 },
        { id: "submission-name-only", studentKey: "name:alex smith", attemptNumber: 1 },
        { id: "submission-cyrillic-name", studentKey: "name:анна иванова", attemptNumber: 1 },
        { id: "submission-later", studentKey: "code:st-42", attemptNumber: 2 },
        { id: "submission-cyrillic-later", studentKey: "code:код-1", attemptNumber: 2 },
      ],
    );
    assert.deepEqual(
      { ...database.prepare("SELECT max_attempts AS maxAttempts FROM assignments WHERE id = 'assignment-legacy'").get() },
      { maxAttempts: null },
      "existing assignments must remain unlimited",
    );
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(
      database.prepare("SELECT COUNT(*) AS count FROM answers WHERE id = 'answer-1'").get().count,
      1,
      "the migration must preserve answer rows",
    );

    const indexes = new Set(
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name),
    );
    assert.ok(indexes.has("idx_submissions_assignment_student_attempt"));
    assert.ok(indexes.has("idx_submissions_assignment_idempotency"));
    assert.ok(indexes.has("idx_submissions_student_key_submitted"));

    // Unlimited legacy assignments continue accepting retries after migration.
    insertCurrentSubmission(database, {
      id: "submission-unlimited-third",
      studentKey: "code:st-42",
      attemptNumber: 3,
      idempotencyKey: "unlimited-third",
    });
    assert.equal(
      database.prepare("SELECT COUNT(*) AS count FROM submissions WHERE student_key = 'code:st-42'").get().count,
      3,
    );

    database.prepare("UPDATE assignments SET max_attempts = 3 WHERE id = 'assignment-legacy'").run();
    assert.throws(
      () => insertCurrentSubmission(database, {
        id: "submission-missing-key",
        studentKey: null,
        attemptNumber: 1,
        idempotencyKey: "missing-key",
      }),
      /invalid_submission_attempt/u,
    );
    assert.throws(
      () => insertCurrentSubmission(database, {
        id: "submission-forbidden-fourth",
        studentKey: "code:st-42",
        attemptNumber: 4,
        idempotencyKey: "forbidden-fourth",
      }),
      /attempt_limit_reached/u,
      "the database trigger must close the race window even if an API check is bypassed",
    );

    insertCurrentSubmission(database, {
      id: "submission-other-student",
      studentKey: "code:other",
      attemptNumber: 1,
      idempotencyKey: "same-request-id",
    });
    assert.throws(
      () => insertCurrentSubmission(database, {
        id: "submission-replayed-request",
        studentKey: "code:third",
        attemptNumber: 1,
        idempotencyKey: "same-request-id",
      }),
      /UNIQUE constraint failed: submissions\.assignment_id, submissions\.idempotency_key/u,
      "one request id must not create two submissions",
    );
    assert.throws(
      () => insertCurrentSubmission(database, {
        id: "submission-duplicate-number",
        studentKey: "code:other",
        attemptNumber: 1,
        idempotencyKey: "different-request-id",
      }),
      /UNIQUE constraint failed: submissions\.assignment_id, submissions\.student_key, submissions\.attempt_number/u,
    );

    assert.throws(
      () => database.prepare("UPDATE assignments SET max_attempts = 0 WHERE id = 'assignment-legacy'").run(),
      /invalid_max_attempts/u,
    );
    assert.throws(
      () => database.prepare("UPDATE assignments SET max_attempts = 11 WHERE id = 'assignment-legacy'").run(),
      /invalid_max_attempts/u,
    );
    assert.throws(
      () => database.prepare("UPDATE assignments SET max_attempts = 1.5 WHERE id = 'assignment-legacy'").run(),
      /invalid_max_attempts/u,
    );
    database.prepare("UPDATE assignments SET status = 'closed' WHERE id = 'assignment-legacy'").run();
    assert.throws(
      () => insertCurrentSubmission(database, {
        id: "submission-closed-assignment",
        studentKey: "code:closed",
        attemptNumber: 1,
        idempotencyKey: "closed-assignment",
      }),
      /assignment_unavailable/u,
    );
    database.prepare("UPDATE assignments SET status = 'active' WHERE id = 'assignment-legacy'").run();
    database.prepare("UPDATE assignments SET max_attempts = NULL WHERE id = 'assignment-legacy'").run();
    assert.equal(
      database.prepare("SELECT max_attempts FROM assignments WHERE id = 'assignment-legacy'").get().max_attempts,
      null,
    );
  } finally {
    database.close();
  }
});

test("keeps attempt and student-profile APIs protected and public payloads answer-safe", async () => {
  const [
    publicAssignment,
    attemptsRoute,
    submitRoute,
    studentsRoute,
    studentDetailRoute,
    assignmentDetailRoute,
    studentUi,
    teacherUi,
    attemptsMigration,
    draftsMigration,
  ] = await Promise.all([
    readFile(new URL("app/api/public/assignments/[token]/route.ts", root), "utf8"),
    readFile(new URL("app/api/public/assignments/[token]/attempts/route.ts", root), "utf8"),
    readFile(new URL("app/api/public/assignments/[token]/submit/route.ts", root), "utf8"),
    readFile(new URL("app/api/students/route.ts", root), "utf8"),
    readFile(new URL("app/api/students/detail/route.ts", root), "utf8"),
    readFile(new URL("app/api/assignments/[id]/route.ts", root), "utf8"),
    readFile(new URL("app/components/StudentAssignment.tsx", root), "utf8"),
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("drizzle/0005_amazing_naoko.sql", root), "utf8"),
    readFile(new URL("drizzle/0006_supreme_praxagora.sql", root), "utf8"),
  ]);

  assert.doesNotMatch(publicAssignment, /correct_answer|correctAnswer/u);
  assert.match(publicAssignment, /maxAttempts: assignment\.max_attempts/u);

  for (const route of [attemptsRoute, submitRoute]) {
    assert.match(route, /sameOrigin\(request\)/u);
    assert.match(route, /studentIdentity\(studentName, studentCode\)/u);
    assert.match(route, /assignment\.max_attempts !== null && !studentCode/u);
  }
  assert.match(attemptsRoute, /COUNT\(\*\) AS attempts[\s\S]*student_key = \?/u);
  assert.match(attemptsRoute, /ATTEMPT_LIMIT_REACHED/u);
  assert.match(attemptsRoute, /export async function PATCH/u);
  assert.match(attemptsRoute, /hashResumeToken/u);
  assert.match(attemptsRoute, /INSERT INTO submission_drafts/u);
  assert.match(attemptsRoute, /UPDATE submission_drafts SET answers_json/u);
  assert.doesNotMatch(attemptsRoute, /correct_answer|correctAnswer/u);
  assert.match(submitRoute, /idempotency_key = \?/u);
  assert.match(submitRoute, /priorSubmission[\s\S]*existingResponse/u);
  assert.match(submitRoute, /COALESCE\(\(SELECT MAX\(attempt_number\)/u);
  assert.match(submitRoute, /INSERT INTO submissions[\s\S]*idempotency_key/u);
  assert.match(submitRoute, /DELETE FROM submission_drafts/u);

  for (const route of [studentsRoute, studentDetailRoute, assignmentDetailRoute]) {
    assert.match(route, /getTeacher\(request\)/u);
  }
  assert.doesNotMatch(studentDetailRoute, /correct_answer|correctAnswer/u);
  assert.match(studentsRoute, /GROUP BY student_key/u);
  assert.match(studentsRoute, /COUNT\(DISTINCT assignment_id\)/u);
  assert.match(studentDetailRoute, /PARTITION BY s\.assignment_id/u);
  assert.match(studentDetailRoute, /WHERE s\.student_key = \?/u);
  assert.match(studentDetailRoute, /export async function DELETE/u);
  assert.match(studentDetailRoute, /sameOrigin\(request\)/u);
  assert.match(studentDetailRoute, /DELETE FROM answers WHERE submission_id IN/u);
  assert.match(studentDetailRoute, /DELETE FROM submissions WHERE student_key = \?/u);
  assert.match(studentDetailRoute, /DELETE FROM submission_drafts WHERE student_key = \?/u);
  assert.match(assignmentDetailRoute, /sameOrigin\(request\)/u);
  assert.match(assignmentDetailRoute, /maxAttempts < 1 \|\| maxAttempts > 10/u);

  assert.match(studentUi, /crypto\.randomUUID\(\)/u);
  assert.match(studentUi, /\/attempts/u);
  assert.match(studentUi, /attemptId/u);
  assert.match(studentUi, /resumeToken/u);
  assert.match(studentUi, /method: "PATCH"/u);
  assert.match(studentUi, /keepalive: true/u);
  assert.match(studentUi, /Пропустить →/u);
  assert.match(studentUi, /К пропущенным/u);
  assert.match(studentUi, /Черновик сохраняется автоматически/u);
  assert.match(studentUi, /Пройти ещё раз/u);
  assert.match(studentUi, /required=\{assignment\.maxAttempts !== null\}/u);
  assert.match(teacherUi, /\/api\/students\/detail\?key=/u);
  assert.match(teacherUi, /StudentDetailModal/u);
  assert.match(teacherUi, /onOpenAttempt/u);
  assert.match(teacherUi, /focusedSubmissionId/u);
  assert.match(teacherUi, /Открыть разбор попытки/u);
  assert.match(teacherUi, /useState<"questions" \| "submissions">\(focusedSubmissionId \? "submissions" : "questions"\)/u);
  assert.match(teacherUi, /useState<string \| null>\(focusedSubmissionId\)/u);
  assert.match(teacherUi, /Попытки и пересдачи/u);
  assert.match(teacherUi, /Удалить ученика/u);
  assert.match(teacherUi, /DeleteStudentModal/u);
  assert.match(teacherUi, /method: "DELETE"/u);

  assert.match(attemptsMigration, /CREATE TRIGGER `enforce_submission_attempt_limit`/u);
  assert.match(attemptsMigration, /RAISE\(ABORT, 'attempt_limit_reached'\)/u);
  assert.match(attemptsMigration, /CREATE UNIQUE INDEX `idx_submissions_assignment_idempotency`/u);
  assert.match(draftsMigration, /CREATE TABLE `submission_drafts`/u);
  assert.match(draftsMigration, /CREATE UNIQUE INDEX `idx_submission_drafts_assignment_student`/u);
  assert.match(draftsMigration, /CREATE UNIQUE INDEX `idx_submission_drafts_resume_token`/u);
});
