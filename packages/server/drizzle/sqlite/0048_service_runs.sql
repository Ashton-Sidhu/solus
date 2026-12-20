CREATE TABLE `service_session` (
	`session_id` text PRIMARY KEY NOT NULL,
	`installation_id` text,
	`service_name` text,
	`owner_key` text,
	`external_id` text,
	`instructions` text,
	`checkouts` text NOT NULL,
	`repositories` text DEFAULT '[]' NOT NULL,
	`person_turns` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_session_by_external_id` ON `service_session` (`owner_key`,`external_id`) WHERE external_id IS NOT NULL;