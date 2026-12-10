DROP INDEX `session_repositories_owner`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `title`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `provider`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `model`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `repository_key`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `branch`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `last_activity_at`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `parent_session_id`;