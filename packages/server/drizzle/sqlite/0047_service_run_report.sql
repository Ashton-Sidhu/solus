DROP TABLE `service_run_event`;--> statement-breakpoint
ALTER TABLE `service_run` ADD `report` text;--> statement-breakpoint
ALTER TABLE `service_run` ADD `report_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `service_run` DROP COLUMN `next_sequence`;