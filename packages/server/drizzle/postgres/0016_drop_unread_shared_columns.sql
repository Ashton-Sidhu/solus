-- previous-version-safe: ship this one release after 0015_unread_columns_optional, when the serving version no longer names these columns
ALTER TABLE "activity" DROP COLUMN "by_kind";--> statement-breakpoint
ALTER TABLE "activity" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "issues" DROP COLUMN "detail_fetched_at";--> statement-breakpoint
ALTER TABLE "plan_index_providers" DROP COLUMN "completed_at";--> statement-breakpoint
ALTER TABLE "plan_index_providers" DROP COLUMN "organization_id";--> statement-breakpoint
ALTER TABLE "runner_delivery_cursors" DROP COLUMN "updated_at";--> statement-breakpoint
ALTER TABLE "session_transcripts" DROP COLUMN "runner_host_id";--> statement-breakpoint
ALTER TABLE "session_turn_diffs" DROP COLUMN "runner_host_id";--> statement-breakpoint
ALTER TABLE "session_turn_diffs" DROP COLUMN "updated_at";--> statement-breakpoint
ALTER TABLE "work_live_docs" DROP COLUMN "updated_at";