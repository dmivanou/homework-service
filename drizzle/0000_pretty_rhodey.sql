CREATE TABLE `answers` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`question_id` text NOT NULL,
	`answer_text` text NOT NULL,
	`score` integer DEFAULT 0 NOT NULL,
	`confidence` integer NOT NULL,
	`status` text NOT NULL,
	`feedback` text NOT NULL,
	`reviewed_at` integer,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_answers_submission_id` ON `answers` (`submission_id`);--> statement-breakpoint
CREATE INDEX `idx_answers_question_id` ON `answers` (`question_id`);--> statement-breakpoint
CREATE INDEX `idx_answers_status` ON `answers` (`status`);--> statement-breakpoint
CREATE TABLE `assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`teacher_id` text NOT NULL,
	`public_token` text NOT NULL,
	`title` text NOT NULL,
	`subject` text NOT NULL,
	`group_name` text NOT NULL,
	`due_at` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`teacher_id`) REFERENCES `teachers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_assignments_public_token` ON `assignments` (`public_token`);--> statement-breakpoint
CREATE INDEX `idx_assignments_teacher_created` ON `assignments` (`teacher_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`sort_order` integer NOT NULL,
	`type` text NOT NULL,
	`prompt` text NOT NULL,
	`correct_answer` text NOT NULL,
	`options_json` text DEFAULT '[]' NOT NULL,
	`accepted_answers_json` text DEFAULT '[]' NOT NULL,
	`points` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_questions_assignment_order` ON `questions` (`assignment_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`teacher_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`teacher_id`) REFERENCES `teachers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_sessions_teacher_id` ON `sessions` (`teacher_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_expires_at` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`student_name` text NOT NULL,
	`student_code` text,
	`score` integer DEFAULT 0 NOT NULL,
	`max_score` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_submissions_assignment_submitted` ON `submissions` (`assignment_id`,`submitted_at`);--> statement-breakpoint
CREATE INDEX `idx_submissions_student_code` ON `submissions` (`student_code`);--> statement-breakpoint
CREATE TABLE `teachers` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_teachers_email` ON `teachers` (`email`);
--> statement-breakpoint
PRAGMA optimize;
