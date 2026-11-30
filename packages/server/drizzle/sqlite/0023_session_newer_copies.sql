CREATE TABLE `session_newer_copies` (
	`session_id` text PRIMARY KEY NOT NULL,
	`host_id` text NOT NULL,
	`noted_at` integer NOT NULL
);
