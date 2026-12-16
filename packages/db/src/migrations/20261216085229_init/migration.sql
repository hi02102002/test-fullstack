CREATE TABLE "listings" (
	"id" text PRIMARY KEY,
	"title" text NOT NULL,
	"area" text NOT NULL,
	"address_hint" text DEFAULT '' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"price_vnd" integer NOT NULL,
	"price_updated_at" text NOT NULL,
	"bedrooms" integer NOT NULL,
	"size_m2" real NOT NULL,
	"pet_policy" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"owner_id" text NOT NULL,
	"owner_name" text DEFAULT '' NOT NULL,
	"owner_phone" text DEFAULT '' NOT NULL,
	"viewing_slots" jsonb DEFAULT '[]' NOT NULL,
	"posted_at" text NOT NULL,
	"status" text NOT NULL,
	"dup_group_id" text,
	"is_primary" boolean DEFAULT true NOT NULL,
	"injection_flag" boolean DEFAULT false NOT NULL,
	"loaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "places" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"aliases" jsonb DEFAULT '[]' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY,
	"session_id" text NOT NULL,
	"sender" text NOT NULL,
	"content" text NOT NULL,
	"payload" jsonb,
	"turn" integer NOT NULL,
	"task_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_briefs" (
	"user_id" text PRIMARY KEY,
	"brief" jsonb NOT NULL,
	"journey_stage" text DEFAULT 'discover' NOT NULL,
	"last_seen_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seen_listings" (
	"user_id" text,
	"listing_id" text,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "seen_listings_pkey" PRIMARY KEY("user_id","listing_id")
);
--> statement-breakpoint
CREATE TABLE "session_state" (
	"session_id" text PRIMARY KEY,
	"state" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY,
	"at" timestamp with time zone NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"action" text NOT NULL,
	"params" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"pending_action_id" text,
	"run_id" text,
	"task_id" text
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" serial PRIMARY KEY,
	"user_id" text NOT NULL,
	"listing_id" text NOT NULL,
	"slot" text NOT NULL,
	"pending_action_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_calls" (
	"call_id" text PRIMARY KEY,
	"run_id" text NOT NULL,
	"task_id" text NOT NULL,
	"session_id" text,
	"plan_id" text,
	"turn" integer NOT NULL,
	"agent" text NOT NULL,
	"subtask_id" text,
	"purpose" text NOT NULL,
	"model" text NOT NULL,
	"provider_host" text NOT NULL,
	"mode" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer NOT NULL,
	"usage_source" text NOT NULL,
	"retry_of" text,
	"latency_ms" integer NOT NULL,
	"degraded" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pending_actions" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"session_id" text,
	"plan_id" text,
	"action" text NOT NULL,
	"params" jsonb NOT NULL,
	"params_hash" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"superseded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" text PRIMARY KEY,
	"session_id" text NOT NULL,
	"run_id" text NOT NULL,
	"task_id" text NOT NULL,
	"turn" integer NOT NULL,
	"plan" jsonb NOT NULL,
	"state" jsonb NOT NULL,
	"status" text NOT NULL,
	"tokens_used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sent_messages" (
	"id" serial PRIMARY KEY,
	"user_id" text NOT NULL,
	"listing_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"body" text NOT NULL,
	"pending_action_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "turns" (
	"id" serial PRIMARY KEY,
	"run_id" text NOT NULL,
	"task_id" text NOT NULL,
	"session_id" text NOT NULL,
	"turn" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "messages_session_idx" ON "messages" ("session_id");--> statement-breakpoint
CREATE INDEX "llm_calls_task_idx" ON "llm_calls" ("run_id","task_id");--> statement-breakpoint
CREATE INDEX "plans_task_idx" ON "plans" ("run_id","task_id");--> statement-breakpoint
CREATE INDEX "turns_task_idx" ON "turns" ("run_id","task_id");