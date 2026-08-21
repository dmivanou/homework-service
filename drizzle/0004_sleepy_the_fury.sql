CREATE TABLE `assignment_materials` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`sort_order` integer NOT NULL,
	`object_key` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `assignments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_assignment_materials_object_key` ON `assignment_materials` (`object_key`);--> statement-breakpoint
CREATE INDEX `idx_assignment_materials_assignment_order` ON `assignment_materials` (`assignment_id`,`sort_order`);--> statement-breakpoint
ALTER TABLE `assignments` ADD `instructions_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_assignments_created_at` ON `assignments` (`created_at`);