CREATE TABLE `service_run` (
	`run_id` text PRIMARY KEY NOT NULL,
	`installation_id` text,
	`owner_key` text,
	`session_id` text NOT NULL,
	`state` text NOT NULL,
	`claim` integer NOT NULL,
	`created_at` integer NOT NULL,
	`trace_ids` text DEFAULT '[]' NOT NULL,
	`report` text,
	`report_version` integer DEFAULT 0 NOT NULL,
	`run` text,
	`idempotency_key` text,
	`request_hash` text
);
--> statement-breakpoint
CREATE INDEX `service_run_by_created_at` ON `service_run` (`created_at`);--> statement-breakpoint
CREATE INDEX `service_run_by_owner` ON `service_run` (`owner_key`,`created_at`) WHERE owner_key IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `service_run_by_idempotency_key` ON `service_run` (`owner_key`,`idempotency_key`) WHERE idempotency_key IS NOT NULL;--> statement-breakpoint
CREATE TABLE `service_session` (
	`session_id` text PRIMARY KEY NOT NULL,
	`installation_id` text,
	`service_name` text,
	`owner_key` text,
	`external_id` text,
	`instructions` text,
	`checkouts` text NOT NULL,
	`repositories` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`person_turns` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_session_by_external_id` ON `service_session` (`owner_key`,`external_id`) WHERE external_id IS NOT NULL;