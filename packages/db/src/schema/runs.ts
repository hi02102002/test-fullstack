import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	serial,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

export const plans = pgTable(
	"plans",
	{
		id: text("id").primaryKey(),
		sessionId: text("session_id").notNull(),
		runId: text("run_id").notNull(),
		taskId: text("task_id").notNull(),
		turn: integer("turn").notNull(),
		plan: jsonb("plan").notNull(),
		/** Trạng thái + output từng subtask, để tiếp tục sau khi user xác nhận. */
		state: jsonb("state").notNull(),
		status: text("status").notNull(),
		tokensUsed: integer("tokens_used").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index("plans_task_idx").on(t.runId, t.taskId)],
);

export const pendingActions = pgTable("pending_actions", {
	id: text("id").primaryKey(),
	userId: text("user_id").notNull(),
	sessionId: text("session_id"),
	planId: text("plan_id"),
	action: text("action").notNull(),
	params: jsonb("params").$type<Record<string, unknown>>().notNull(),
	paramsHash: text("params_hash").notNull(),
	expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
	usedAt: bigint("used_at", { mode: "number" }),
	supersededBy: text("superseded_by"),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const bookings = pgTable("bookings", {
	id: serial("id").primaryKey(),
	userId: text("user_id").notNull(),
	listingId: text("listing_id").notNull(),
	slot: text("slot").notNull(),
	pendingActionId: text("pending_action_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const sentMessages = pgTable("sent_messages", {
	id: serial("id").primaryKey(),
	userId: text("user_id").notNull(),
	listingId: text("listing_id").notNull(),
	ownerId: text("owner_id").notNull(),
	body: text("body").notNull(),
	pendingActionId: text("pending_action_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const auditLog = pgTable("audit_log", {
	id: serial("id").primaryKey(),
	at: timestamp("at", { withTimezone: true }).notNull(),
	userId: text("user_id").notNull(),
	role: text("role").notNull(),
	action: text("action").notNull(),
	params: jsonb("params").notNull(),
	result: jsonb("result").notNull(),
	pendingActionId: text("pending_action_id"),
	runId: text("run_id"),
	taskId: text("task_id"),
});

export const llmCalls = pgTable(
	"llm_calls",
	{
		callId: text("call_id").primaryKey(),
		runId: text("run_id").notNull(),
		taskId: text("task_id").notNull(),
		sessionId: text("session_id"),
		planId: text("plan_id"),
		turn: integer("turn").notNull(),
		agent: text("agent").notNull(),
		subtaskId: text("subtask_id"),
		purpose: text("purpose").notNull(),
		model: text("model").notNull(),
		providerHost: text("provider_host").notNull(),
		mode: text("mode").notNull(),
		inputTokens: integer("input_tokens").notNull(),
		cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
		outputTokens: integer("output_tokens").notNull(),
		usageSource: text("usage_source").notNull(),
		retryOf: text("retry_of"),
		latencyMs: integer("latency_ms").notNull(),
		degraded: boolean("degraded").notNull().default(false),
		error: text("error"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index("llm_calls_task_idx").on(t.runId, t.taskId)],
);

export const turns = pgTable(
	"turns",
	{
		id: serial("id").primaryKey(),
		runId: text("run_id").notNull(),
		taskId: text("task_id").notNull(),
		sessionId: text("session_id").notNull(),
		turn: integer("turn").notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
		durationMs: integer("duration_ms").notNull(),
	},
	(t) => [index("turns_task_idx").on(t.runId, t.taskId)],
);
