CREATE TABLE `member_projects` (
	`user_id` text NOT NULL,
	`path` text NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `path`)
);
