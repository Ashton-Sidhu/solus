CREATE TABLE `vault_items` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text DEFAULT 'local' NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`reference` text,
	`field_names` text NOT NULL,
	`always_allow_agents` integer DEFAULT 0 NOT NULL,
	`source` text NOT NULL,
	`source_updated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `vault_items_by_reference` ON `vault_items` (`reference`);