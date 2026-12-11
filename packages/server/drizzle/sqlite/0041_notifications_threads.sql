CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`subject_key` text NOT NULL,
	`subject` text NOT NULL,
	`title` text NOT NULL,
	`event_id` text NOT NULL,
	`kind` text NOT NULL,
	`facts` text NOT NULL,
	`by` text NOT NULL,
	`text` text,
	`asks` integer NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer,
	`done_at` integer,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_event` ON `notifications` (`organization_id`,`user_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `notifications_for_user` ON `notifications` (`user_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `notifications_by_subject` ON `notifications` (`organization_id`,`subject_key`,`user_id`,`created_at`,`id`);