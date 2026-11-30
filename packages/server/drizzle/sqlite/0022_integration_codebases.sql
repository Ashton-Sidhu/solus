ALTER TABLE `integration` ADD `codebase_id` text;--> statement-breakpoint
ALTER TABLE `integration` ADD `codebase_name` text;--> statement-breakpoint
ALTER TABLE `integration` ADD `off_in_codebases` text DEFAULT '[]' NOT NULL;