CREATE TABLE "announcement_receipts" (
	"announcement_id" text,
	"user_id" text,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "announcement_receipts_pkey" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "announcements" (
	"id" text PRIMARY KEY,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"audience" text NOT NULL,
	"groups" text[] NOT NULL,
	"status" text NOT NULL,
	"publish_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_requests" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"category" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"internal_note" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "monitor_issues" ADD COLUMN "rule_key" text;--> statement-breakpoint
ALTER TABLE "monitor_issues" ADD COLUMN "dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitor_issues" ADD COLUMN "recovered_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "announcement_receipts_user_idx" ON "announcement_receipts" ("user_id");--> statement-breakpoint
CREATE INDEX "announcements_status_publish_idx" ON "announcements" ("status","publish_at");--> statement-breakpoint
CREATE INDEX "monitor_events_time_idx" ON "monitor_events" ("created_at");--> statement-breakpoint
CREATE INDEX "monitor_issues_rule_time_idx" ON "monitor_issues" ("environment","rule_key","last_seen");--> statement-breakpoint
CREATE INDEX "support_requests_updated_idx" ON "support_requests" ("updated_at","id");--> statement-breakpoint
CREATE INDEX "support_requests_user_idx" ON "support_requests" ("user_id");--> statement-breakpoint
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "announcement_receipts_announcement_id_announcements_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE CASCADE;