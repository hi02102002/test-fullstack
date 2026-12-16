import { randomBytes } from "node:crypto";

import {
	type ConfirmStore,
	createConfirmGate,
	type PendingAction,
} from "@hoanghuy-test-mid/core";
import { type Database, schema } from "@hoanghuy-test-mid/db";
import type { CallRecord, CallSink } from "@hoanghuy-test-mid/llm";
import { redact } from "@hoanghuy-test-mid/llm";
import { and, eq, isNull } from "drizzle-orm";

// Lưu thẻ xác nhận và nhật ký token vào Postgres.

export function dbConfirmStore(
	db: Database,
	ctx: { sessionId?: string | null; planId?: string | null } = {},
): ConfirmStore {
	const t = schema.pendingActions;
	const toRecord = (r: typeof t.$inferSelect): PendingAction => ({
		id: r.id,
		userId: r.userId,
		action: r.action,
		params: r.params,
		paramsHash: r.paramsHash,
		expiresAt: r.expiresAt,
		usedAt: r.usedAt,
		supersededBy: r.supersededBy,
	});
	return {
		async insert(r) {
			await db.insert(t).values({
				id: r.id,
				userId: r.userId,
				sessionId: ctx.sessionId ?? null,
				planId: ctx.planId ?? null,
				action: r.action,
				params: r.params,
				paramsHash: r.paramsHash,
				expiresAt: r.expiresAt,
				usedAt: r.usedAt,
				supersededBy: r.supersededBy,
			});
		},
		async get(id) {
			const [r] = await db.select().from(t).where(eq(t.id, id));
			return r ? toRecord(r) : null;
		},
		async markUsed(id, at) {
			// Nguyên tử: chỉ một request song song cập nhật được dòng chưa dùng.
			const rows = await db
				.update(t)
				.set({ usedAt: at })
				.where(and(eq(t.id, id), isNull(t.usedAt), isNull(t.supersededBy)))
				.returning({ id: t.id });
			return rows.length === 1;
		},
		async supersede(id, byId) {
			await db.update(t).set({ supersededBy: byId }).where(eq(t.id, id));
		},
	};
}

/** Khoá ký token xác nhận: sinh ngẫu nhiên mỗi lần khởi động (token sống tối đa 10 phút). */
const CONFIRM_SECRET =
	process.env.CONFIRM_SECRET && process.env.CONFIRM_SECRET.length >= 16
		? process.env.CONFIRM_SECRET
		: randomBytes(32).toString("hex");

export function confirmGate(
	db: Database,
	ctx: { sessionId?: string | null; planId?: string | null } = {},
) {
	return createConfirmGate(dbConfirmStore(db, ctx), CONFIRM_SECRET);
}

export function dbCallSink(db: Database): CallSink {
	return {
		async record(c: CallRecord) {
			await db.insert(schema.llmCalls).values({
				callId: c.call_id,
				runId: c.run_id,
				taskId: c.task_id,
				sessionId: c.session_id,
				planId: c.plan_id,
				turn: c.turn,
				agent: c.agent,
				subtaskId: c.subtask_id,
				purpose: c.purpose,
				model: c.model,
				providerHost: c.provider_host,
				mode: c.mode,
				inputTokens: c.input_tokens,
				cachedInputTokens: c.cached_input_tokens,
				outputTokens: c.output_tokens,
				usageSource: c.usage_source,
				retryOf: c.retry_of,
				latencyMs: c.latency_ms,
				degraded: c.degraded,
				error: c.error ? redact(c.error) : null,
			});
		},
	};
}
