PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_personal_documents` (
	`organization_id` text DEFAULT 'local' NOT NULL,
	`person_key` text NOT NULL,
	`kind` text NOT NULL,
	`content` text DEFAULT '{}' NOT NULL,
	`account_revision` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `person_key`, `kind`)
);
--> statement-breakpoint
INSERT INTO `__new_personal_documents`("organization_id", "person_key", "kind", "content", "account_revision", "updated_at") SELECT "organization_id", "person_key", "kind", "content", "account_revision", "updated_at" FROM `personal_documents`;--> statement-breakpoint
DROP TABLE `personal_documents`;--> statement-breakpoint
ALTER TABLE `__new_personal_documents` RENAME TO `personal_documents`;--> statement-breakpoint
PRAGMA foreign_keys=ON;