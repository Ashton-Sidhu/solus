-- Schema cleanup. Each data move runs before the drop of the column or table it reads.
ALTER TABLE `resource_links` ADD `owner_session_id` text;--> statement-breakpoint
ALTER TABLE `session_records` ADD `delegation_exchange_id` text;--> statement-breakpoint
ALTER TABLE `session_records` ADD `active_since` integer;--> statement-breakpoint
ALTER TABLE `works` ADD `mirrored_doc` text;--> statement-breakpoint
-- A work's upstream doc link was the one key of the `meta` JSON; it is a column now, as on `plan_annotations`.
UPDATE `works` SET `mirrored_doc` = json_extract(`meta`, '$.mirroredDoc')
  WHERE json_valid(`meta`) AND json_type(`meta`, '$.mirroredDoc') = 'object';--> statement-breakpoint
-- `active_since` is the later of a person's unsettle and the last prompt: the one time PR settling reads.
UPDATE `session_records` SET `active_since` = MAX(COALESCE(`unsettled_at`, 0), COALESCE(`last_prompt_at`, 0))
  WHERE `unsettled_at` IS NOT NULL OR `last_prompt_at` IS NOT NULL;--> statement-breakpoint
-- The delegation id is the exchange id, the name the transcript index uses too.
UPDATE `session_records` SET `delegation_exchange_id` = `delegation_message_id`;--> statement-breakpoint
-- The session of an `output` edge is the link's owner (`IssueLink.ownerSessionId`).
UPDATE `resource_links` SET `owner_session_id` = `via_session_id`;--> statement-breakpoint
-- A plan is bookmarked exactly when it has a bookmark time.
UPDATE `plan_annotations` SET `bookmarked_at` = COALESCE(`updated_at`, 0) WHERE `bookmarked` = 1 AND `bookmarked_at` IS NULL;--> statement-breakpoint
UPDATE `plan_annotations` SET `bookmarked_at` = NULL WHERE COALESCE(`bookmarked`, 0) <> 1 AND `bookmarked_at` IS NOT NULL;--> statement-breakpoint
-- Tasks are issues (0013_issues): the stored 'task' kind values become 'issue'. A row that an
-- 'issue' row of the same identity already replaced is the older copy, and goes.
UPDATE `session_records` SET `settled_by` = 'issue' WHERE `settled_by` = 'task';--> statement-breakpoint
UPDATE OR IGNORE `personal_resource_state` SET `resource_kind` = 'issue' WHERE `resource_kind` = 'task';--> statement-breakpoint
DELETE FROM `personal_resource_state` WHERE `resource_kind` = 'task';--> statement-breakpoint
UPDATE OR IGNORE `comment_threads` SET `subject_kind` = 'issue' WHERE `subject_kind` = 'task';--> statement-breakpoint
DELETE FROM `comment_threads` WHERE `subject_kind` = 'task';--> statement-breakpoint
UPDATE OR IGNORE `resource_links` SET `source_kind` = 'issue' WHERE `source_kind` = 'task';--> statement-breakpoint
DELETE FROM `resource_links` WHERE `source_kind` = 'task';--> statement-breakpoint
UPDATE OR IGNORE `resource_links` SET `target_kind` = 'issue' WHERE `target_kind` = 'task';--> statement-breakpoint
DELETE FROM `resource_links` WHERE `target_kind` = 'task';--> statement-breakpoint
UPDATE `activity` SET `subject_kind` = 'issue' WHERE `subject_kind` = 'task';--> statement-breakpoint
UPDATE `notifications` SET `kind` = 'issue.assigned' WHERE `kind` = 'task.assigned';--> statement-breakpoint
UPDATE `notifications` SET `facts` = json_set(`facts`, '$.kind', 'issue.assigned') WHERE json_valid(`facts`) AND json_extract(`facts`, '$.kind') = 'task.assigned';--> statement-breakpoint
UPDATE `notifications` SET `resource_key` = 'issue:' || substr(`resource_key`, 6) WHERE `resource_key` LIKE 'task:%';--> statement-breakpoint
UPDATE `notifications` SET `resource` = json_object('kind', 'issue', 'issueId', json_extract(`resource`, '$.taskId')) WHERE json_valid(`resource`) AND json_extract(`resource`, '$.kind') = 'task';--> statement-breakpoint
-- An issue's read time is each person's own now. The one host-wide time was the host owner's:
-- the only person with a `local:` key, read from the rows they wrote (their key is not in this file).
INSERT INTO `personal_resource_state` (`organization_id`, `resource_kind`, `resource_id`, `created_by`, `viewed_at`)
  SELECT 'local', 'issue', `issues`.`id`, `owner`.`person_key`, `issues`.`last_read_at`
  FROM `issues`, (
    SELECT `person_key` FROM (
      SELECT `created_by` AS `person_key` FROM `session_records` WHERE `created_by` LIKE 'local:%'
      UNION ALL SELECT `created_by` FROM `works` WHERE `created_by` LIKE 'local:%'
      UNION ALL SELECT `created_by` FROM `apps` WHERE `created_by` LIKE 'local:%'
      UNION ALL SELECT `created_by` FROM `personal_resource_state` WHERE `created_by` LIKE 'local:%'
      UNION ALL SELECT `person_key` FROM `personal_documents` WHERE `person_key` LIKE 'local:%'
    ) GROUP BY `person_key` ORDER BY COUNT(*) DESC, `person_key` LIMIT 1
  ) AS `owner`
  WHERE `issues`.`last_read_at` IS NOT NULL
  ON CONFLICT (`organization_id`, `resource_kind`, `resource_id`, `created_by`) DO UPDATE SET `viewed_at` = excluded.`viewed_at`;--> statement-breakpoint
-- Where an asset was uploaded is an operation receipt now, so a finished upload is not repeated.
INSERT OR IGNORE INTO `operation_receipts` (`scope`, `namespace`, `key`, `request_hash`, `result_id`, `expires_at`)
  SELECT `provider` || ':' || `target_key`, 'asset-publication', `asset_id`, NULL, `remote_url`, NULL FROM `asset_publications`;--> statement-breakpoint
-- A built version is `active` when it is `apps.active_version`, else `superseded`: one stored state.
UPDATE `app_versions` SET `state` = 'built' WHERE `state` IN ('active', 'superseded');--> statement-breakpoint
DROP TABLE `asset_publications`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text DEFAULT 'local' NOT NULL,
	`created_by` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`project` text,
	`verification` text NOT NULL,
	`replay_key` text,
	`actions` text NOT NULL,
	`addresses` text,
	`author` text NOT NULL,
	`copied_url_hash` text,
	`lost_count` integer DEFAULT 0 NOT NULL,
	`lost_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);--> statement-breakpoint
INSERT INTO `__new_webhooks`("id", "organization_id", "created_by", "name", "enabled", "project", "verification", "replay_key", "actions", "addresses", "author", "copied_url_hash", "lost_count", "lost_at", "created_at", "updated_at") SELECT "id", "organization_id", "created_by", "name", "enabled", "project", "verification", "replay_key", "actions", "addresses", "author", "copied_url_hash", "lost_count", "lost_at", "created_at", "updated_at" FROM `webhooks`;--> statement-breakpoint
DROP TABLE `webhooks`;--> statement-breakpoint
ALTER TABLE `__new_webhooks` RENAME TO `webhooks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `webhooks_by_creator` ON `webhooks` (`organization_id`,`created_by`);--> statement-breakpoint
CREATE INDEX `webhooks_by_project` ON `webhooks` (`project`);--> statement-breakpoint
-- A webhook with every address takes requests at an address source a later version adds: null.
UPDATE `webhooks` SET `addresses` = NULL
  WHERE json_valid(`addresses`) AND (SELECT COUNT(DISTINCT `value`) FROM json_each(`webhooks`.`addresses`) WHERE `value` IN ('solus','tailscale-funnel','custom','tailscale-serve','tailnet','lan','localhost')) = 7;--> statement-breakpoint
ALTER TABLE `issues` DROP COLUMN `assignee`;--> statement-breakpoint
ALTER TABLE `issues` DROP COLUMN `assignee_avatar_url`;--> statement-breakpoint
ALTER TABLE `issues` DROP COLUMN `last_read_at`;--> statement-breakpoint
ALTER TABLE `personal_documents` DROP COLUMN `source`;--> statement-breakpoint
ALTER TABLE `plan_annotations` DROP COLUMN `bookmarked`;--> statement-breakpoint
ALTER TABLE `session_repositories` DROP COLUMN `running_since`;--> statement-breakpoint
ALTER TABLE `resource_links` DROP COLUMN `via_session_id`;--> statement-breakpoint
ALTER TABLE `session_records` DROP COLUMN `delegation_message_id`;--> statement-breakpoint
ALTER TABLE `session_records` DROP COLUMN `unsettled_at`;--> statement-breakpoint
ALTER TABLE `session_records` DROP COLUMN `last_prompt_at`;--> statement-breakpoint
ALTER TABLE `works` DROP COLUMN `meta`;
