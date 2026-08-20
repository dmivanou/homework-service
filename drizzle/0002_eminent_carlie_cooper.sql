CREATE TABLE `teacher_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`invited_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`invited_by`) REFERENCES `teachers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_teacher_invites_token_hash` ON `teacher_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_teacher_invites_invited_by` ON `teacher_invites` (`invited_by`);--> statement-breakpoint
CREATE INDEX `idx_teacher_invites_expires_at` ON `teacher_invites` (`expires_at`);--> statement-breakpoint
ALTER TABLE `teachers` ADD `role` text DEFAULT 'teacher' NOT NULL;
--> statement-breakpoint
PRAGMA optimize;
