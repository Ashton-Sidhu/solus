DROP INDEX `spans_trace`;--> statement-breakpoint
CREATE INDEX `spans_trace_timing` ON `spans` (`trace_id`,`ended_at`,`started_at`,`kind`,`span_id`);