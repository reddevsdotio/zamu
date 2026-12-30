CREATE TABLE "usage_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"actor_id" uuid,
	"on_behalf_of_id" uuid,
	"client" text NOT NULL,
	"client_version" text,
	"route" text,
	"project_key" text,
	"task_key" text,
	"status" integer,
	"code" text,
	"duration_ms" integer,
	"machine" text,
	"branch" text,
	"props" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "usage_event_kind_check" CHECK ("kind" in ('view', 'ui', 'api', 'cli')),
	CONSTRAINT "usage_event_client_check" CHECK ("client" in ('browser', 'desktop', 'cli', 'other'))
);
--> statement-breakpoint
CREATE INDEX "usage_event_workspaceId_occurredAt_id_idx" ON "usage_event" ("workspace_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "usage_event_workspaceId_kind_name_occurredAt_idx" ON "usage_event" ("workspace_id","kind","name","occurred_at");--> statement-breakpoint
CREATE INDEX "usage_event_workspaceId_taskKey_occurredAt_idx" ON "usage_event" ("workspace_id","task_key","occurred_at");--> statement-breakpoint
CREATE INDEX "usage_event_occurredAt_idx" ON "usage_event" ("occurred_at");--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_workspace_id_organization_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_on_behalf_of_id_user_id_fkey" FOREIGN KEY ("on_behalf_of_id") REFERENCES "user"("id") ON DELETE SET NULL;