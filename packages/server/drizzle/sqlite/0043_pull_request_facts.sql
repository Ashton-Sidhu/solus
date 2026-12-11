CREATE TABLE `pull_request_facts` (
	`viewer` text NOT NULL,
	`repository` text NOT NULL,
	`user_id` text NOT NULL,
	`facts` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`viewer`, `repository`, `user_id`)
);
