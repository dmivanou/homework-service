import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const teachers = sqliteTable("teachers", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role", { enum: ["admin", "teacher"] }).notNull().default("teacher"),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [uniqueIndex("idx_teachers_email").on(table.email)]);

export const teacherInvites = sqliteTable("teacher_invites", {
  id: text("id").primaryKey(),
  invitedBy: text("invited_by").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  uniqueIndex("idx_teacher_invites_token_hash").on(table.tokenHash),
  index("idx_teacher_invites_invited_by").on(table.invitedBy),
  index("idx_teacher_invites_expires_at").on(table.expiresAt),
]);

export const passwordResetTokens = sqliteTable("password_reset_tokens", {
  id: text("id").primaryKey(),
  teacherId: text("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  createdBy: text("created_by").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  uniqueIndex("idx_password_reset_tokens_hash").on(table.tokenHash),
  index("idx_password_reset_tokens_teacher").on(table.teacherId),
  index("idx_password_reset_tokens_expires").on(table.expiresAt),
]);

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  teacherId: text("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [index("idx_sessions_teacher_id").on(table.teacherId), index("idx_sessions_expires_at").on(table.expiresAt)]);

export const authAttempts = sqliteTable("auth_attempts", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  windowStartedAt: integer("window_started_at").notNull(),
  blockedUntil: integer("blocked_until").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [index("idx_auth_attempts_updated_at").on(table.updatedAt)]);

export const assignments = sqliteTable("assignments", {
  id: text("id").primaryKey(),
  teacherId: text("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
  publicToken: text("public_token").notNull(),
  title: text("title").notNull(),
  subject: text("subject").notNull(),
  groupName: text("group_name").notNull(),
  instructionsText: text("instructions_text").notNull().default(""),
  dueAt: integer("due_at"),
  maxAttempts: integer("max_attempts"),
  status: text("status", { enum: ["draft", "active", "closed"] }).notNull().default("active"),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  uniqueIndex("idx_assignments_public_token").on(table.publicToken),
  index("idx_assignments_teacher_created").on(table.teacherId, table.createdAt),
  index("idx_assignments_created_at").on(table.createdAt),
]);

export const assignmentMaterials = sqliteTable("assignment_materials", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => assignments.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  uniqueIndex("idx_assignment_materials_object_key").on(table.objectKey),
  index("idx_assignment_materials_assignment_order").on(table.assignmentId, table.sortOrder),
]);

export const questions = sqliteTable("questions", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => assignments.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull(),
  type: text("type", { enum: ["test", "text"] }).notNull(),
  prompt: text("prompt").notNull(),
  correctAnswer: text("correct_answer").notNull(),
  optionsJson: text("options_json").notNull().default("[]"),
  acceptedAnswersJson: text("accepted_answers_json").notNull().default("[]"),
  points: integer("points").notNull().default(1),
}, (table) => [index("idx_questions_assignment_order").on(table.assignmentId, table.sortOrder)]);

export const submissions = sqliteTable("submissions", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => assignments.id, { onDelete: "cascade" }),
  studentName: text("student_name").notNull(),
  studentCode: text("student_code"),
  studentKey: text("student_key"),
  attemptNumber: integer("attempt_number").notNull().default(1),
  idempotencyKey: text("idempotency_key"),
  score: integer("score").notNull().default(0),
  maxScore: integer("max_score").notNull().default(0),
  status: text("status", { enum: ["graded", "review"] }).notNull(),
  submittedAt: integer("submitted_at").notNull(),
}, (table) => [
  index("idx_submissions_assignment_submitted").on(table.assignmentId, table.submittedAt),
  index("idx_submissions_student_code").on(table.studentCode),
  index("idx_submissions_student_key_submitted").on(table.studentKey, table.submittedAt),
  uniqueIndex("idx_submissions_assignment_student_attempt").on(table.assignmentId, table.studentKey, table.attemptNumber),
  uniqueIndex("idx_submissions_assignment_idempotency").on(table.assignmentId, table.idempotencyKey),
]);

export const submissionDrafts = sqliteTable("submission_drafts", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => assignments.id, { onDelete: "cascade" }),
  studentName: text("student_name").notNull(),
  studentCode: text("student_code"),
  studentKey: text("student_key").notNull(),
  attemptId: text("attempt_id").notNull(),
  resumeTokenHash: text("resume_token_hash").notNull(),
  answersJson: text("answers_json").notNull().default("{}"),
  currentQuestionIndex: integer("current_question_index").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  uniqueIndex("idx_submission_drafts_assignment_student").on(table.assignmentId, table.studentKey),
  uniqueIndex("idx_submission_drafts_resume_token").on(table.resumeTokenHash),
  index("idx_submission_drafts_updated_at").on(table.updatedAt),
]);

export const answers = sqliteTable("answers", {
  id: text("id").primaryKey(),
  submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
  questionId: text("question_id").notNull().references(() => questions.id, { onDelete: "cascade" }),
  answerText: text("answer_text").notNull(),
  score: integer("score").notNull().default(0),
  confidence: integer("confidence").notNull(),
  status: text("status", { enum: ["correct", "incorrect", "review"] }).notNull(),
  feedback: text("feedback").notNull(),
  reviewedAt: integer("reviewed_at"),
}, (table) => [
  index("idx_answers_submission_id").on(table.submissionId),
  index("idx_answers_question_id").on(table.questionId),
  index("idx_answers_status").on(table.status),
]);
