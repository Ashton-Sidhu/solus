CREATE TABLE `codebase_checkouts` (
	`codebase_id` text NOT NULL,
	`host_id` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`repository_key` text NOT NULL,
	PRIMARY KEY(`codebase_id`, `host_id`, `path`)
);
