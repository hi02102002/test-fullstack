import { deepMaskPhones } from "@hoanghuy-test-mid/core";
import { type Database, getSettings, schema } from "@hoanghuy-test-mid/db";
import { publicConfig, redact } from "@hoanghuy-test-mid/llm";
import { asc, eq } from "drizzle-orm";

// Nhật ký đánh giá theo đúng định dạng đề (được thêm trường, không bớt).
// Không chứa API Key hay số điện thoại đầy đủ.

type CallRow = typeof schema.llmCalls.$inferSelect;
type SubtaskState = {
	status: string;
	tokens_used: number;
	token_budget: number;
	note?: string;
};

function callOut(c: CallRow) {
	return {
		call_id: c.callId,
		turn: c.turn,
		agent: c.agent,
		subtask_id: c.subtaskId,
		purpose: c.purpose,
		input_tokens: c.inputTokens,
		cached_input_tokens: c.cachedInputTokens,
		output_tokens: c.outputTokens,
		usage_source: c.usageSource,
		retry_of: c.retryOf,
		latency_ms: c.latencyMs,
		// trường thêm
		plan_id: c.planId,
		model: c.model,
		mode: c.mode,
		estimated: c.usageSource === "estimated",
		degraded: c.degraded,
		error: c.error,
		at: c.createdAt.toISOString(),
	};
}

function totals(calls: CallRow[]) {
	const input = calls.reduce((n, c) => n + c.inputTokens, 0);
	const output = calls.reduce((n, c) => n + c.outputTokens, 0);
	return {
		calls: calls.length,
		input_tokens: input,
		output_tokens: output,
		total_tokens: input + output,
		cached_input_tokens: calls.reduce((n, c) => n + c.cachedInputTokens, 0),
	};
}

export async function exportLog(db: Database) {
	const s = await getSettings(db);
	const [calls, plans, turns] = await Promise.all([
		db
			.select()
			.from(schema.llmCalls)
			.where(eq(schema.llmCalls.runId, s.runId))
			.orderBy(asc(schema.llmCalls.createdAt)),
		db
			.select()
			.from(schema.plans)
			.where(eq(schema.plans.runId, s.runId))
			.orderBy(asc(schema.plans.createdAt)),
		db.select().from(schema.turns).where(eq(schema.turns.runId, s.runId)),
	]);
	const live = calls.filter((c) => c.mode === "live");
	const cfg = publicConfig();
	const taskIds = [
		...new Set([
			...turns.map((t) => t.taskId),
			...calls.map((c) => c.taskId),
			...plans.map((p) => p.taskId),
		]),
	];

	const tasks = taskIds.map((taskId) => {
		const tc = calls.filter((c) => c.taskId === taskId);
		const tp = plans.filter((p) => p.taskId === taskId);
		const subtasks = tp.flatMap((p) =>
			Object.entries(p.state as Record<string, SubtaskState>).map(
				([id, st]) => ({
					id,
					status: st.status,
					tokens_used: st.tokens_used,
					token_budget: st.token_budget,
					// trường thêm
					plan_id: p.id,
					turn: p.turn,
					note: st.note ?? null,
				}),
			),
		);
		return {
			task_id: taskId,
			duration_ms: turns
				.filter((t) => t.taskId === taskId)
				.reduce((n, t) => n + t.durationMs, 0),
			plan: {
				note: tp.length
					? `${tp.length} kế hoạch đã sinh (mỗi lượt một kế hoạch); bản đầy đủ ở plans[]`
					: "không có kế hoạch",
				plans: tp.map((p) => ({
					plan_id: p.id,
					turn: p.turn,
					status: p.status,
					tokens_used: p.tokensUsed,
					plan: p.plan,
				})),
			},
			subtasks,
			calls: tc.map(callOut),
			totals: totals(tc),
			// trường thêm
			turns: turns.filter((t) => t.taskId === taskId).length,
			by_agent: Object.fromEntries(
				[...new Set(tc.map((c) => c.agent))].map((a) => [
					a,
					totals(tc.filter((c) => c.agent === a)),
				]),
			),
		};
	});

	const out = {
		run_id: s.runId,
		model: live.at(-1)?.model ?? cfg.model ?? "mock",
		provider_host: live.at(-1)?.providerHost ?? cfg.host ?? "mock",
		exported_at: new Date().toISOString(),
		mode: cfg.mode,
		tasks,
	};
	// Lớp redact cuối: che số, xoá mọi chuỗi giống khoá.
	return JSON.parse(redact(JSON.stringify(deepMaskPhones(out))));
}

/** Tổng hợp cho màn Plan & Log: theo nhiệm vụ, theo lượt, theo agent. */
export async function logSummary(db: Database, taskId?: string) {
	const s = await getSettings(db);
	const calls = await db
		.select()
		.from(schema.llmCalls)
		.where(eq(schema.llmCalls.runId, s.runId))
		.orderBy(asc(schema.llmCalls.createdAt));
	const scoped = taskId ? calls.filter((c) => c.taskId === taskId) : calls;
	const group = (key: (c: CallRow) => string) =>
		Object.entries(
			scoped.reduce<Record<string, CallRow[]>>((acc, c) => {
				const k = key(c);
				acc[k] = [...(acc[k] ?? []), c];
				return acc;
			}, {}),
		).map(([k, v]) => ({ key: k, ...totals(v) }));
	return {
		run_id: s.runId,
		task_id: taskId ?? null,
		totals: totals(scoped),
		by_task: group((c) => c.taskId),
		by_turn: group((c) => `${c.taskId}#${c.turn}`),
		by_agent: group((c) => c.agent),
		calls: scoped.slice(-200).map(callOut),
	};
}

export const tokensService = {
	export: exportLog,
	summary: logSummary,
};
