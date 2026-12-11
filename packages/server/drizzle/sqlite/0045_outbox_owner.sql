DELETE FROM `outbox_ops`;--> statement-breakpoint
DROP INDEX `outbox_ops_by_resource`;--> statement-breakpoint
ALTER TABLE `outbox_ops` ADD `organization_id` text NOT NULL;--> statement-breakpoint
ALTER TABLE `outbox_ops` ADD `created_by` text NOT NULL;--> statement-breakpoint
CREATE INDEX `outbox_ops_by_creator` ON `outbox_ops` (`created_by`,`domain`,`resource_id`,`id`);