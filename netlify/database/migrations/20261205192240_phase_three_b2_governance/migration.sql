CREATE TABLE "privacy_requests" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "privacy_request_kind_check" CHECK ("kind" IN ('export', 'deletion')),
	CONSTRAINT "privacy_request_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX "documents_user_id_idx" ON "documents" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_request_open_idx" ON "privacy_requests" ("user_id","kind") WHERE "status" IN ('pending', 'approved');--> statement-breakpoint
CREATE INDEX "privacy_request_user_time_idx" ON "privacy_requests" ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "privacy_request_time_idx" ON "privacy_requests" ("created_at");