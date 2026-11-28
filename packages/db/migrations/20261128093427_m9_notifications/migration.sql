CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"workspace_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"task_id" uuid NOT NULL,
	"comment_id" uuid,
	"actor_id" uuid,
	"on_behalf_of_id" uuid,
	"status_to" text,
	"cause" text,
	"on_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_kind_check" CHECK ("kind" in ('mention', 'assigned', 'review', 'agent_finished', 'check_again', 'due')),
	CONSTRAINT "notification_status_to_check" CHECK (("status_to" is null or "status_to" in ('in_review', 'done')) and ("kind" in ('review', 'agent_finished')) = ("status_to" is not null)),
	CONSTRAINT "notification_on_date_check" CHECK (("kind" in ('check_again', 'due')) = ("on_date" is not null)),
	CONSTRAINT "notification_comment_check" CHECK ("comment_id" is null or "kind" = 'mention')
);
--> statement-breakpoint
CREATE TABLE "notification_setting" (
	"user_id" uuid,
	"kind" text,
	"enabled" boolean NOT NULL,
	CONSTRAINT "notification_setting_pkey" PRIMARY KEY("user_id","kind"),
	CONSTRAINT "notification_setting_kind_check" CHECK ("kind" in ('mention', 'assigned', 'review', 'agent_finished', 'dates'))
);
--> statement-breakpoint
CREATE INDEX "notification_recipientId_workspaceId_createdAt_idx" ON "notification" ("recipient_id","workspace_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_recipientId_workspaceId_unread_idx" ON "notification" ("recipient_id","workspace_id") WHERE "read_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_recipientId_taskId_kind_onDate_unique" ON "notification" ("recipient_id","task_id","kind","on_date") WHERE "on_date" is not null;--> statement-breakpoint
CREATE INDEX "notification_createdAt_idx" ON "notification" ("created_at");--> statement-breakpoint
CREATE INDEX "notification_taskId_idx" ON "notification" ("task_id");--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_workspace_id_organization_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_recipient_id_user_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_task_id_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_comment_id_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comment"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_on_behalf_of_id_user_id_fkey" FOREIGN KEY ("on_behalf_of_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notification_setting" ADD CONSTRAINT "notification_setting_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;