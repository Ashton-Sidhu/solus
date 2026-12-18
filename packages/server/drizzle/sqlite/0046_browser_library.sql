CREATE TABLE `browser_library` (
	`created_by` text NOT NULL,
	`collection` text NOT NULL,
	`scope` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`folder` text NOT NULL,
	`description` text NOT NULL,
	`favorite` integer NOT NULL,
	`visits` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`created_by`, `collection`, `scope`, `url`)
);
--> statement-breakpoint
CREATE INDEX `browser_library_recent` ON `browser_library` (`created_by`,`collection`,`scope`,`updated_at`);