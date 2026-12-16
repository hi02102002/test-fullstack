import { randomUUID } from "node:crypto";

import {
	emptyBrief,
	refreshStaleness,
	type SearchBrief,
	type Viewer,
} from "@hoanghuy-test-mid/core";
import { and, eq, isNull } from "drizzle-orm";

import type { Database } from "../index";
import {
	appSettings,
	auditLog,
	bookings,
	llmCalls,
	messages,
	pendingActions,
	plans,
	type SessionStateValue,
	searchBriefs,
	seenListings,
	sentMessages,
	sessionState,
	sessions,
	turns,
} from "../schema";
import {
	getSettings,
	newRunId,
	nowFrom,
	setSettings,
	viewerOf,
} from "./settings";

export const emptyState = (): SessionStateValue => ({
	last_shown_ids: [],
	pending_question: null,
	active_plan_id: null,
	turn: 0,
	guest_brief: null,
});

/** Phiên hiện tại; tạo mới nếu chưa có. */
export async function currentSession(
	db: Database,
): Promise<{ id: string; viewer: Viewer; state: SessionStateValue }> {
	const s = await getSettings(db);
	if (s.sessionId) {
		const [st] = await db
			.select()
			.from(sessionState)
			.where(eq(sessionState.sessionId, s.sessionId));
		if (st) return { id: s.sessionId, viewer: viewerOf(s), state: st.state };
	}
	return startSession(db);
}

async function startSession(db: Database) {
	const s = await getSettings(db);
	const id = randomUUID();
	const viewer = viewerOf({ ...s, sessionId: id });
	await db.insert(sessions).values({
		id,
		userId: viewer.id ?? "anonymous",
		role: s.role,
		startedAt: nowFrom(s),
	});
	await db.insert(sessionState).values({ sessionId: id, state: emptyState() });
	await setSettings(db, { sessionId: id });
	return { id, viewer, state: emptyState() };
}

export async function saveState(
	db: Database,
	sessionId: string,
	state: SessionStateValue,
): Promise<void> {
	await db
		.insert(sessionState)
		.values({ sessionId, state })
		.onConflictDoUpdate({
			target: sessionState.sessionId,
			set: { state, updatedAt: new Date() },
		});
}

/**
 * Phiên mới: giữ bộ nhớ hồ sơ (Brief, đã xem), xoá tầng phiên, huỷ thẻ xác nhận chưa dùng,
 * và đánh stale viewing_* trong Brief (D14, D18).
 */
export async function newSession(db: Database) {
	const s = await getSettings(db);
	const t = nowFrom(s);
	if (s.sessionId) {
		await db
			.update(sessions)
			.set({ endedAt: t })
			.where(eq(sessions.id, s.sessionId));
		await db
			.update(pendingActions)
			.set({ supersededBy: "session_ended" })
			.where(
				and(
					eq(pendingActions.sessionId, s.sessionId),
					isNull(pendingActions.usedAt),
				),
			);
	}
	const viewer = viewerOf(s);
	if (viewer.role === "renter" && viewer.id) {
		const brief = await loadBrief(db, viewer.id);
		if (brief)
			await storeBrief(
				db,
				viewer.id,
				refreshStaleness(brief, t, { newSession: true }),
			);
	}
	await setSettings(db, { sessionId: null });
	return startSession(db);
}

/** Reset toàn bộ: xoá mọi state, giữ listings + places (D18). API Key trong RAM không bị đụng tới. */
export async function resetAll(db: Database) {
	await db.transaction(async (tx) => {
		for (const t of [
			messages,
			sessionState,
			sessions,
			searchBriefs,
			seenListings,
			plans,
			pendingActions,
			bookings,
			sentMessages,
			auditLog,
			llmCalls,
			turns,
			appSettings,
		]) {
			await tx.delete(t);
		}
	});
	await setSettings(db, { runId: newRunId() });
	return startSession(db);
}

// ---------- Brief ----------

async function loadBrief(
	db: Database,
	userId: string,
): Promise<SearchBrief | null> {
	const [r] = await db
		.select()
		.from(searchBriefs)
		.where(eq(searchBriefs.userId, userId));
	return r ? (r.brief as SearchBrief) : null;
}

async function storeBrief(
	db: Database,
	userId: string,
	brief: SearchBrief,
): Promise<void> {
	await db
		.insert(searchBriefs)
		.values({ userId, brief })
		.onConflictDoUpdate({
			target: searchBriefs.userId,
			set: { brief, updatedAt: new Date() },
		});
}

/** Renter/owner: Brief ở tầng hồ sơ. Guest: Brief chỉ sống trong phiên (D28). */
export async function getBrief(
	db: Database,
	viewer: Viewer,
	sessionId: string,
	now: Date,
): Promise<SearchBrief> {
	if (viewer.role === "guest" || !viewer.id) {
		const [st] = await db
			.select()
			.from(sessionState)
			.where(eq(sessionState.sessionId, sessionId));
		return (st?.state.guest_brief as SearchBrief | null) ?? emptyBrief();
	}
	const b = await loadBrief(db, viewer.id);
	return b ? refreshStaleness(b, now) : emptyBrief();
}

export async function saveBrief(
	db: Database,
	viewer: Viewer,
	sessionId: string,
	brief: SearchBrief,
): Promise<void> {
	if (viewer.role === "guest" || !viewer.id) {
		const [st] = await db
			.select()
			.from(sessionState)
			.where(eq(sessionState.sessionId, sessionId));
		await saveState(db, sessionId, {
			...(st?.state ?? emptyState()),
			guest_brief: brief,
		});
		return;
	}
	await storeBrief(db, viewer.id, brief);
}

// ---------- Đã xem ----------

export async function markSeen(
	db: Database,
	userId: string,
	ids: string[],
	at: Date,
): Promise<void> {
	for (const listingId of ids) {
		await db
			.insert(seenListings)
			.values({ userId, listingId, seenAt: at })
			.onConflictDoNothing();
	}
	await db
		.insert(searchBriefs)
		.values({ userId, brief: emptyBrief(), lastSeenAt: at })
		.onConflictDoUpdate({
			target: searchBriefs.userId,
			set: { lastSeenAt: at },
		});
}

export async function seenState(
	db: Database,
	userId: string,
): Promise<{ seen: Set<string>; lastSeenAt: Date | null }> {
	const rows = await db
		.select()
		.from(seenListings)
		.where(eq(seenListings.userId, userId));
	const [b] = await db
		.select({ at: searchBriefs.lastSeenAt })
		.from(searchBriefs)
		.where(eq(searchBriefs.userId, userId));
	return {
		seen: new Set(rows.map((r) => r.listingId)),
		lastSeenAt: b?.at ?? null,
	};
}
