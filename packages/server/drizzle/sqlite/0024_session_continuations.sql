CREATE TABLE `session_continuations` (
	`session_id` text PRIMARY KEY NOT NULL,
	`continuation` text NOT NULL,
	`actor` text NOT NULL,
	`next_prompt` text,
	`updated_at` integer NOT NULL
);
