CREATE TABLE "support_messages" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "support_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"request_id" text NOT NULL,
	"sender" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_messages_sender_check" CHECK ("sender" IN ('owner', 'student'))
);
--> statement-breakpoint
ALTER TABLE "support_requests" ADD COLUMN "owner_read_through" integer;--> statement-breakpoint
ALTER TABLE "support_requests" ADD COLUMN "student_read_through" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "support_messages_thread_idx" ON "support_messages" ("request_id","id");--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_request_id_support_requests_id_fkey" FOREIGN KEY ("request_id") REFERENCES "support_requests"("id") ON DELETE CASCADE;