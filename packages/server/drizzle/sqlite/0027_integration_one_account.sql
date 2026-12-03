-- One account for each person on an integration: the accounts added after the first
-- ("Add another account") go. A person adds the server again to use a second account.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_integration_connection` (
	`integration_id` text NOT NULL,
	`user_id` text,
	`status` text NOT NULL,
	`source` text DEFAULT 'host' NOT NULL,
	`label` text,
	`info` text,
	`error` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`integration_id`, `user_id`)
);
--> statement-breakpoint
INSERT INTO `__new_integration_connection`("integration_id", "user_id", "status", "source", "label", "info", "error", "updated_at") SELECT "integration_id", "user_id", "status", "source", "label", "info", "error", "updated_at" FROM `integration_connection` WHERE "account_id" = 'default';--> statement-breakpoint
DROP TABLE `integration_connection`;--> statement-breakpoint
ALTER TABLE `__new_integration_connection` RENAME TO `integration_connection`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_integration_server_facts` (
	`integration_id` text NOT NULL,
	`user_id` text NOT NULL,
	`verdict` text,
	`verdict_at` integer,
	`facts` text,
	`stored_at` integer NOT NULL,
	PRIMARY KEY(`integration_id`, `user_id`)
);
--> statement-breakpoint
INSERT INTO `__new_integration_server_facts`("integration_id", "user_id", "verdict", "verdict_at", "facts", "stored_at") SELECT "integration_id", "user_id", "verdict", "verdict_at", "facts", "stored_at" FROM `integration_server_facts` WHERE "account_id" = 'default';--> statement-breakpoint
DROP TABLE `integration_server_facts`;--> statement-breakpoint
ALTER TABLE `__new_integration_server_facts` RENAME TO `integration_server_facts`;--> statement-breakpoint
DELETE FROM `integration_resource_watch` WHERE "account_id" <> 'default';--> statement-breakpoint
ALTER TABLE `integration_resource_watch` DROP COLUMN `account_id`;--> statement-breakpoint
DELETE FROM `mcp_task` WHERE "account_id" <> 'default';--> statement-breakpoint
ALTER TABLE `mcp_task` DROP COLUMN `account_id`;