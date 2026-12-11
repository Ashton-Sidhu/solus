CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"subject_key" text NOT NULL,
	"subject" text NOT NULL,
	"title" text NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"facts" text NOT NULL,
	"by" text NOT NULL,
	"text" text,
	"asks" boolean NOT NULL,
	"created_at" bigint NOT NULL,
	"read_at" bigint,
	"done_at" bigint,
	"resolved_at" bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_event" ON "notifications" USING btree ("organization_id","user_id","event_id");--> statement-breakpoint
CREATE INDEX "notifications_for_user" ON "notifications" USING btree ("user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "notifications_by_subject" ON "notifications" USING btree ("organization_id","subject_key","user_id","created_at","id");