CREATE TABLE `submission_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`student_name` text NOT NULL,
	`student_code` text,
	`student_key` text NOT NULL,
	`attempt_id` text NOT NULL,
	`resume_token_hash` text NOT NULL,
	`answers_json` text DEFAULT '{}' NOT NULL,
	`current_question_index` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submission_drafts_assignment_student` ON `submission_drafts` (`assignment_id`,`student_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submission_drafts_resume_token` ON `submission_drafts` (`resume_token_hash`);--> statement-breakpoint
CREATE INDEX `idx_submission_drafts_updated_at` ON `submission_drafts` (`updated_at`);