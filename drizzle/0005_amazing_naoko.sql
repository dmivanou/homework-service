ALTER TABLE `assignments` ADD `max_attempts` integer;--> statement-breakpoint
ALTER TABLE `submissions` ADD `student_key` text;--> statement-breakpoint
ALTER TABLE `submissions` ADD `attempt_number` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `submissions` ADD `idempotency_key` text;--> statement-breakpoint
UPDATE `submissions`
SET `student_key` = CASE
  WHEN TRIM(COALESCE(`student_code`, '')) <> '' THEN 'code:' || LOWER(TRIM(`student_code`))
  ELSE 'name:' || LOWER(TRIM(`student_name`))
END;--> statement-breakpoint
-- SQLite LOWER handles ASCII only. Normalize Russian and Belarusian capitals here so
-- legacy work is grouped with new submissions normalized by lib/students.ts.
UPDATE `submissions` SET `student_key` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(`student_key`), 'А', 'а'), 'Б', 'б'), 'В', 'в'), 'Г', 'г'), 'Д', 'д'), 'Е', 'е'), 'Ё', 'ё'), 'Ж', 'ж'), 'З', 'з'), 'И', 'и'), 'Й', 'й'), 'К', 'к'), 'Л', 'л'), 'М', 'м'), 'Н', 'н'), 'О', 'о'), 'П', 'п'), 'Р', 'р'), 'С', 'с'), 'Т', 'т'), 'У', 'у'), 'Ф', 'ф'), 'Х', 'х'), 'Ц', 'ц'), 'Ч', 'ч'), 'Ш', 'ш'), 'Щ', 'щ'), 'Ъ', 'ъ'), 'Ы', 'ы'), 'Ь', 'ь'), 'Э', 'э'), 'Ю', 'ю'), 'Я', 'я'), 'І', 'і'), 'Ў', 'ў'), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ');--> statement-breakpoint
UPDATE `submissions` AS `target`
SET `attempt_number` = (
  SELECT COUNT(*)
  FROM `submissions` AS `earlier`
  WHERE `earlier`.`assignment_id` = `target`.`assignment_id`
    AND `earlier`.`student_key` = `target`.`student_key`
    AND (
      `earlier`.`submitted_at` < `target`.`submitted_at`
      OR (`earlier`.`submitted_at` = `target`.`submitted_at` AND `earlier`.`id` <= `target`.`id`)
    )
);--> statement-breakpoint
CREATE INDEX `idx_submissions_student_key_submitted` ON `submissions` (`student_key`,`submitted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submissions_assignment_student_attempt` ON `submissions` (`assignment_id`,`student_key`,`attempt_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submissions_assignment_idempotency` ON `submissions` (`assignment_id`,`idempotency_key`);--> statement-breakpoint
CREATE TRIGGER `validate_assignment_max_attempts_insert`
BEFORE INSERT ON `assignments`
WHEN NEW.`max_attempts` IS NOT NULL AND (
  TYPEOF(NEW.`max_attempts`) <> 'integer' OR NEW.`max_attempts` < 1 OR NEW.`max_attempts` > 10
)
BEGIN
  SELECT RAISE(ABORT, 'invalid_max_attempts');
END;--> statement-breakpoint
CREATE TRIGGER `validate_assignment_max_attempts_update`
BEFORE UPDATE OF `max_attempts` ON `assignments`
WHEN NEW.`max_attempts` IS NOT NULL AND (
  TYPEOF(NEW.`max_attempts`) <> 'integer' OR NEW.`max_attempts` < 1 OR NEW.`max_attempts` > 10
)
BEGIN
  SELECT RAISE(ABORT, 'invalid_max_attempts');
END;--> statement-breakpoint
CREATE TRIGGER `validate_submission_attempt_fields`
BEFORE INSERT ON `submissions`
WHEN TYPEOF(NEW.`attempt_number`) <> 'integer' OR NEW.`attempt_number` < 1
  OR (
    (SELECT `max_attempts` FROM `assignments` WHERE `id` = NEW.`assignment_id`) IS NOT NULL
    AND TRIM(COALESCE(NEW.`student_key`, '')) = ''
  )
BEGIN
  SELECT RAISE(ABORT, 'invalid_submission_attempt');
END;--> statement-breakpoint
CREATE TRIGGER `enforce_submission_assignment_open`
BEFORE INSERT ON `submissions`
WHEN NOT EXISTS (
  SELECT 1 FROM `assignments`
  WHERE `id` = NEW.`assignment_id`
    AND `status` = 'active'
    AND (`due_at` IS NULL OR `due_at` > CAST(STRFTIME('%s', 'now') AS INTEGER) * 1000)
)
BEGIN
  SELECT RAISE(ABORT, 'assignment_unavailable');
END;--> statement-breakpoint
CREATE TRIGGER `enforce_submission_attempt_limit`
BEFORE INSERT ON `submissions`
WHEN NEW.`student_key` IS NOT NULL
  AND (SELECT `max_attempts` FROM `assignments` WHERE `id` = NEW.`assignment_id`) IS NOT NULL
  AND (
    SELECT COUNT(*) FROM `submissions`
    WHERE `assignment_id` = NEW.`assignment_id` AND `student_key` = NEW.`student_key`
  ) >= (SELECT `max_attempts` FROM `assignments` WHERE `id` = NEW.`assignment_id`)
BEGIN
  SELECT RAISE(ABORT, 'attempt_limit_reached');
END;
