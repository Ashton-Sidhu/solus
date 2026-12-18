CREATE TABLE `service_run` (
	`run_id` text PRIMARY KEY NOT NULL,
	`installation_id` text NOT NULL,
	`session_id` text NOT NULL,
	`state` text NOT NULL,
	`claim` integer NOT NULL,
	`next_sequence` integer NOT NULL,
	`created_at` integer NOT NULL,
	`trace_ids` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `service_run_by_created_at` ON `service_run` (`created_at`);--> statement-breakpoint
CREATE TABLE `service_run_event` (
	`run_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`run_id`, `sequence`)
);
--> statement-breakpoint
CREATE TABLE `service_session` (
	`session_id` text PRIMARY KEY NOT NULL,
	`installation_id` text NOT NULL,
	`service_name` text NOT NULL,
	`instructions` text,
	`checkouts` text NOT NULL,
	`repositories` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`person_turns` text DEFAULT '{}' NOT NULL
);
