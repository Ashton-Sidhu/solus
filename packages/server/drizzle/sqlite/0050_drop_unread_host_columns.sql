ALTER TABLE `integration_resource_watch` DROP COLUMN `organization_id`;--> statement-breakpoint
ALTER TABLE `integration_server_facts` DROP COLUMN `stored_at`;--> statement-breakpoint
ALTER TABLE `mcp_task` DROP COLUMN `organization_id`;--> statement-breakpoint
ALTER TABLE `run_exchanges` DROP COLUMN `run_id`;--> statement-breakpoint
ALTER TABLE `run_queue` DROP COLUMN `updated_at`;--> statement-breakpoint
ALTER TABLE `session_continuations` DROP COLUMN `updated_at`;--> statement-breakpoint
ALTER TABLE `vault_items` DROP COLUMN `organization_id`;