DROP INDEX "activity_for_user";--> statement-breakpoint
ALTER TABLE "activity" ALTER COLUMN "by_kind" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_index_providers" ALTER COLUMN "completed_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "runner_delivery_cursors" ALTER COLUMN "updated_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "session_transcripts" ALTER COLUMN "runner_host_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "session_turn_diffs" ALTER COLUMN "runner_host_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "session_turn_diffs" ALTER COLUMN "updated_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "work_live_docs" ALTER COLUMN "updated_at" DROP NOT NULL;