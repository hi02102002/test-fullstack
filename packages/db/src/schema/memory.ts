import {
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	serial,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

export const appSettings = pgTable("app_settings", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const searchBriefs = pgTable("search_briefs", {
	userId: text("user_id").primaryKey(),
	brief: jsonb("brief").notNull(),
	journeyStage: text("journey_stage").notNull().default("discover"),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const seenListings = pgTable(
	"seen_listings",
	{
		userId: text("user_id").notNull(),
		listingId: text("listing_id").notNull(),
		seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
	},
	(t) => [primaryKey({ columns: [t.userId, t.listingId] })],
);

export const sessions = pgTable("sessions", {
	id: text("id").primaryKey(),
	userId: text("user_id").notNull(),
	role: text("role").notNull(),
	startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
	endedAt: timestamp("ended_at", { withTimezone: true }),
});

export type SessionStateValue = {
	last_shown_ids: string[];
	pending_question: unknown | null;
	active_plan_id: string | null;
	turn: number;
	guest_brief: unknown | null;
	/** Căn user đã chọn bằng tham chiếu / quick reply. */
	selected_id?: string | null;
	/** Bước của plan gần nhất, để chạy lại bằng code khi user bấm quick reply (không gọi lại NLU). */
	last_steps?: string[];
	/** Bản nháp gần nhất, dùng lại khi chỉ đổi giờ (tin nháp có placeholder {thoi_gian}). */
	last_draft?: {
		listing_id: string;
		text: string;
		questions: string[];
		degraded: boolean;
	} | null;
};

export const sessionState = pgTable("session_state", {
	sessionId: text("session_id").primaryKey(),
	state: jsonb("state").$type<SessionStateValue>().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const messages = pgTable(
	"messages",
	{
		id: serial("id").primaryKey(),
		sessionId: text("session_id").notNull(),
		sender: text("sender").notNull(),
		content: text("content").notNull(),
		payload: jsonb("payload"),
		turn: integer("turn").notNull(),
		taskId: text("task_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index("messages_session_idx").on(t.sessionId)],
);
