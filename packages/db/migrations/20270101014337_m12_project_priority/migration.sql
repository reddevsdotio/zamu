ALTER TABLE "project" ADD COLUMN "priority" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "priority_position" integer;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_priority_check" CHECK ("priority" between 0 and 2);--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_priority_position_check" CHECK ("priority_position" >= 0);