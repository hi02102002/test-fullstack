import { randomUUID } from "node:crypto";

import {
	applyPatch,
	BRIEF_KEYS,
	type BriefKey,
	type BriefPatch,
	buildPlan,
	canonicalJson,
	clearCriterion,
	DEGRADE_AT,
	fold,
	maskPhonesInText,
	type Plan,
	type QuickAction,
	requiredMissing,
	resolveConflict,
	type SearchBrief,
	TASK_TOKEN_BUDGET,
	vnDate,
	vnParts,
} from "@hoanghuy-test-mid/core";
import {
	createListingService,
	currentSession,
	type Database,
	getBrief,
	getSettings,
	markSeen,
	nowFrom,
	saveBrief,
	saveState,
	schema,
} from "@hoanghuy-test-mid/db";
import { publicConfig } from "@hoanghuy-test-mid/llm";
import { and, eq, isNull, ne, sql } from "drizzle-orm";

import { type NluResult, understand } from "./nlu";
import { compose, type TurnReply } from "./respond";
import { naturalize } from "./responder";
import { initState, type RunCtx, runPlan, type SubtaskState } from "./run";
import { dbCallSink } from "./stores";

export type PlanView = {
	plan_id: string;
	task_id: string;
	intent: string;
	status: string;
	tokens_used: number;
	token_budget: number;
	parallel_groups: string[][];
	sync_points: string[];
	dropped_steps: string[];
	subtasks: (Plan["subtasks"][number] & SubtaskState)[];
	plan: Plan;
};

export type TurnResult = TurnReply & {
	session_id: string;
	turn: number;
	task_id: string;
	mode: "live" | "mock";
	tokens: number;
	nlu_source: NluResult["source"];
	plan: PlanView | null;
};

async function loadCtx(db: Database) {
	const settings = await getSettings(db);
	const session = await currentSession(db);
	const now = nowFrom(settings);
	const svc = createListingService(db);
	const [listings, places] = await Promise.all([
		svc.all({ role: "system_model", id: null }),
		svc.places(),
	]);
	const brief = await getBrief(db, session.viewer, session.id, now);
	// Lượt trong nhật ký đánh số theo (run, nhiệm vụ): mỗi mã nhiệm vụ bắt đầu từ lượt 1 (D25).
	const [done] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(schema.turns)
		.where(
			and(
				eq(schema.turns.runId, settings.runId),
				eq(schema.turns.taskId, settings.taskId),
			),
		);
	return {
		settings,
		session,
		now,
		listings,
		places,
		brief,
		turn: (done?.n ?? 0) + 1,
		sessionTurn: session.state.turn + 1,
	};
}
type Ctx = Awaited<ReturnType<typeof loadCtx>>;

const DEFAULT_STEPS = ["search", "rank:3"];

/** Chuỗi so sánh được của các giá trị trong Brief (bỏ qua trạng thái, thời điểm). */
function briefValues(b: SearchBrief): string {
	return canonicalJson(
		Object.fromEntries(BRIEF_KEYS.map((k) => [k, b[k].value])),
	);
}

async function execute(
	db: Database,
	ctx: Ctx,
	nlu: NluResult,
	opts: {
		planId: string;
		userText: string;
		startedAt: number;
		selectedId: string | null;
		brief?: SearchBrief;
	},
): Promise<TurnResult> {
	const sink = dbCallSink(db);
	const plan = buildPlan({
		taskId: ctx.settings.taskId,
		intent: nlu.intent,
		steps: nlu.steps,
		now: ctx.now,
		modelNlu: nlu.source !== "fastpath",
	});
	plan.plan_id = opts.planId;
	const state = initState(plan);
	const s1 = state.S1;
	if (s1) {
		s1.status = "done";
		s1.tokens_used = nlu.tokens;
		s1.note =
			nlu.source === "fastpath"
				? "đường nhanh bằng regex, 0 token"
				: nlu.source === "model"
					? modelNote(nlu)
					: "regex (mock/fallback)";
	}

	const rc: RunCtx = {
		db,
		sink,
		now: ctx.now,
		viewer: ctx.session.viewer,
		sessionId: ctx.session.id,
		runId: ctx.settings.runId,
		taskId: ctx.settings.taskId,
		turn: ctx.turn,
		plan,
		brief: opts.brief ?? ctx.brief,
		nlu,
		listings: ctx.listings,
		places: ctx.places,
		shownIds: ctx.session.state.last_shown_ids,
		selectedId: opts.selectedId,
		reuseDraft: ctx.session.state.last_draft ?? null,
		tokensUsed: nlu.tokens,
		budget: TASK_TOKEN_BUDGET,
		degradeAt: DEGRADE_AT,
		replan: null,
		notes: [],
		out: {},
		state,
	};
	const briefBefore = briefValues(rc.brief);
	await runPlan(rc);
	const reply = compose(rc);

	// Tuỳ chọn (mặc định tắt): model viết lại câu trả lời cho tự nhiên. Tính vào bước respond và ngân sách.
	const respondTask = plan.subtasks.find((t) => t.step === "respond");
	if (
		ctx.settings.naturalReplies &&
		publicConfig().mode === "live" &&
		rc.tokensUsed < rc.budget * rc.degradeAt
	) {
		const nat = await naturalize({
			text: reply.text,
			mustKeep: reply.listings.map((l) => l.price_label),
			callCtx: {
				runId: rc.runId,
				taskId: rc.taskId,
				sessionId: rc.sessionId,
				planId: plan.plan_id,
				turn: ctx.turn,
				agent: "responder",
				subtaskId: respondTask?.id ?? null,
				purpose: "natural_reply",
			},
			sink,
		});
		rc.tokensUsed += nat.tokens;
		const st = respondTask ? state[respondTask.id] : undefined;
		if (st) {
			st.tokens_used += nat.tokens;
			st.token_budget = 900 + 350;
			st.note = nat.text
				? "model viết lại câu trả lời"
				: "giữ bản mẫu (bản viết lại không đạt kiểm tra)";
		}
		if (nat.text) reply.text = nat.text;
	}

	// Replan: Brief đổi hoặc có thẻ mới → huỷ mọi thẻ xác nhận cũ chưa dùng của phiên này.
	if (reply.card || briefValues(rc.brief) !== briefBefore) {
		await db
			.update(schema.pendingActions)
			.set({ supersededBy: `replaced:turn-${ctx.turn}` })
			.where(
				and(
					eq(schema.pendingActions.sessionId, rc.sessionId),
					isNull(schema.pendingActions.usedAt),
					isNull(schema.pendingActions.supersededBy),
					...(reply.card
						? [
								ne(
									schema.pendingActions.id,
									reply.card.token.split(".")[0] ?? "",
								),
							]
						: []),
				),
			);
	}

	await saveBrief(db, rc.viewer, rc.sessionId, rc.brief);
	const shown = reply.listings.length
		? reply.listings.map((l) => l.id)
		: ctx.session.state.last_shown_ids;
	const selected =
		rc.out.slots?.listing_id ??
		rc.selectedId ??
		rc.out.rank?.top[0]?.listing.id ??
		ctx.session.state.selected_id ??
		null;
	await saveState(db, rc.sessionId, {
		...ctx.session.state,
		turn: ctx.sessionTurn,
		last_shown_ids: shown,
		pending_question: reply.question
			? {
					type: reply.question.type,
					key: reply.question.key ?? null,
					question: reply.question.question,
				}
			: null,
		active_plan_id: plan.plan_id,
		selected_id: selected,
		last_steps: nlu.steps.length
			? nlu.steps
			: (ctx.session.state.last_steps ?? []),
		last_draft: rc.out.draft
			? {
					listing_id: rc.out.draft.listing_id,
					text: rc.out.draft.text,
					questions: rc.out.draft.questions,
					degraded: rc.out.draft.degraded,
				}
			: (ctx.session.state.last_draft ?? null),
	});
	if (rc.viewer.role === "renter" && rc.viewer.id && reply.listings.length)
		await markSeen(
			db,
			rc.viewer.id,
			reply.listings.map((l) => l.id),
			ctx.now,
		);

	const statuses = Object.values(state).map((x) => x.status);
	const status = statuses.includes("awaiting_confirmation")
		? "awaiting_confirmation"
		: rc.replan
			? "replanned"
			: statuses.includes("failed")
				? "partial"
				: "done";
	await db.insert(schema.plans).values({
		id: plan.plan_id,
		sessionId: rc.sessionId,
		runId: rc.runId,
		taskId: rc.taskId,
		turn: ctx.turn,
		plan,
		state,
		status,
		tokensUsed: rc.tokensUsed,
	});
	await db.insert(schema.messages).values([
		{
			sessionId: rc.sessionId,
			sender: "user",
			content: opts.userText,
			turn: ctx.turn,
			taskId: rc.taskId,
		},
		{
			sessionId: rc.sessionId,
			sender: "assistant",
			content: reply.text,
			// Đủ trường để tải lại hội thoại hiển thị giống lúc chạy (lượt, token, nguồn hiểu yêu cầu).
			payload: {
				...reply,
				session_id: rc.sessionId,
				turn: ctx.turn,
				task_id: rc.taskId,
				tokens: rc.tokensUsed,
				nlu_source: nlu.source,
				mode: publicConfig().mode,
			},
			turn: ctx.turn,
			taskId: rc.taskId,
		},
	]);
	await db.insert(schema.turns).values({
		runId: rc.runId,
		taskId: rc.taskId,
		sessionId: rc.sessionId,
		turn: ctx.turn,
		startedAt: new Date(opts.startedAt),
		durationMs: Date.now() - opts.startedAt,
	});

	return {
		...reply,
		session_id: rc.sessionId,
		turn: ctx.turn,
		task_id: rc.taskId,
		mode: publicConfig().mode,
		tokens: rc.tokensUsed,
		nlu_source: nlu.source,
		plan: {
			plan_id: plan.plan_id,
			task_id: plan.task_id,
			intent: plan.intent,
			status,
			tokens_used: rc.tokensUsed,
			token_budget: plan.total_budget.tokens,
			parallel_groups: plan.parallel_groups,
			sync_points: plan.sync_points,
			dropped_steps: plan.dropped_steps,
			subtasks: plan.subtasks.map((t) => ({
				...t,
				...(state[t.id] as SubtaskState),
			})),
			plan,
		},
	};
}

export async function handleMessage(
	db: Database,
	rawText: string,
): Promise<TurnResult> {
	const startedAt = Date.now();
	const ctx = await loadCtx(db);
	const text = maskPhonesInText(rawText).trim().slice(0, 1000);
	const planId = `PL-${randomUUID()}`;
	const pq = ctx.session.state.pending_question as { question?: string } | null;
	const shown = ctx.listings.filter((l) =>
		ctx.session.state.last_shown_ids.includes(l.id),
	);
	const nlu = await understand({
		text,
		now: ctx.now,
		areas: [
			...new Set(
				ctx.listings.filter((l) => l.status === "active").map((l) => l.area),
			),
		],
		places: ctx.places,
		listingIndex: ctx.listings
			.filter((l) => l.status === "active")
			.map((l) => fold(`${l.title} ${l.address_hint}`)),
		brief: ctx.brief,
		shown: ctx.session.state.last_shown_ids.flatMap((id) =>
			shown.filter((l) => l.id === id),
		),
		pendingQuestion: pq?.question ?? null,
		callCtx: {
			runId: ctx.settings.runId,
			taskId: ctx.settings.taskId,
			sessionId: ctx.session.id,
			planId,
			turn: ctx.turn,
			agent: "nlu",
			subtaskId: "S1",
			purpose: "understand",
		},
		sink: dbCallSink(db),
	});
	if (
		nlu.intent === "smalltalk" &&
		nlu.source === "fastpath" &&
		nlu.steps.length === 0 &&
		requiredMissing(ctx.brief).length === 0
	)
		nlu.steps = ["new_since_last", "rank:3"];
	// "Căn thứ N" khi phiên này chưa hiển thị danh sách nào: tìm lại theo nhu cầu đang nhớ rồi chọn
	// theo thứ tự đó (làm trước một bước, nói rõ giả định), thay vì bỏ qua câu hỏi.
	const onlySelect =
		nlu.steps.length > 0 && nlu.steps.every((s) => s.startsWith("select:"));
	if (
		onlySelect &&
		ctx.session.state.last_shown_ids.length === 0 &&
		requiredMissing(ctx.brief).length === 0
	) {
		nlu.steps = ["search", "rank:3", ...nlu.steps];
		nlu.assumptions.push(
			"Phiên này chưa hiển thị danh sách nào; mình tìm lại theo nhu cầu đang nhớ rồi chọn theo thứ tự của kết quả đó.",
		);
	}
	const hasRank = nlu.steps.some((s) => s.startsWith("rank"));
	return execute(db, ctx, nlu, {
		planId,
		userText: text,
		startedAt,
		selectedId: hasRank ? null : (ctx.session.state.selected_id ?? null),
	});
}

const INTENT_STEPS: Record<string, string[]> = {
	search: ["search", "rank:3"],
	compare: ["search", "rank:3", "compare"],
	book: ["slots", "book_viewing"],
	message: ["draft_msg"],
	new_listings: ["new_since_last", "rank:5"],
};

/** Một lượt từ nút bấm nhanh: hành động có cấu trúc, không gọi model, chạy lại plan bằng code. */
export async function handleAction(
	db: Database,
	action: QuickAction,
	label: string,
): Promise<TurnResult> {
	const startedAt = Date.now();
	const ctx = await loadCtx(db);
	const lastSteps = ctx.session.state.last_steps?.length
		? ctx.session.state.last_steps
		: DEFAULT_STEPS;
	const patches: BriefPatch[] = [];
	let brief = ctx.brief;
	let steps = lastSteps;
	let selectedId = ctx.session.state.selected_id ?? null;
	const assumptions: string[] = [];

	switch (action.type) {
		case "set_brief":
		case "relax":
			if (action.value === null) brief = clearCriterion(brief, action.key);
			else
				patches.push({
					key: action.key,
					value: action.value,
					source: "quick_reply",
				} as BriefPatch);
			break;
		case "resolve_conflict":
			brief = resolveConflict(brief, action.choice, {
				now: ctx.now,
				turn: ctx.turn,
			});
			break;
		case "choose_slot": {
			const p = vnParts(new Date(action.slot));
			patches.push(
				{
					key: "viewing_date",
					value: vnDate(new Date(action.slot)),
					source: "quick_reply",
				},
				{
					key: "viewing_time",
					value: `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`,
					source: "quick_reply",
				},
			);
			// Đã có căn thì chỉ dựng lại thẻ cho căn đó, không tìm/xếp hạng lại (tránh lặp danh sách).
			steps = selectedId
				? [
						`select:${selectedId}`,
						"slots",
						"book_viewing",
						...(steps.includes("draft_msg") ? ["draft_msg"] : []),
					]
				: steps.includes("book_viewing")
					? steps
					: [...steps, "slots", "book_viewing"];
			break;
		}
		case "select_listing":
			selectedId = action.listing_id;
			steps = [
				...steps.filter(
					(s) =>
						!s.startsWith("select") &&
						!s.startsWith("rank") &&
						s !== "compare" &&
						s !== "search" &&
						!s.startsWith("distance"),
				),
				`select:${action.listing_id}`,
			];
			break;
		case "set_intent":
			steps = INTENT_STEPS[action.intent] ?? DEFAULT_STEPS;
			break;
	}

	if (action.type === "resolve_conflict" || action.type === "set_brief") {
		const COMMIT = /^(select|slots|book_viewing|draft_msg|send_msg)(:|$)/;
		steps = steps.filter((s) => !COMMIT.test(s));
		if (!steps.some((s) => /^(search|new_since_last)(:|$)/.test(s)))
			steps = DEFAULT_STEPS;
	}
	// Áp patch ngay để Brief nhất quán (bước understand trong plan chạy với patch rỗng).
	if (patches.length)
		brief = applyPatch(brief, patches, { now: ctx.now, turn: ctx.turn }).brief;

	const nlu: NluResult = {
		intent: "select",
		confidence: 1,
		patches: [],
		refs: [],
		steps,
		assumptions,
		vague: [],
		ordinal: null,
		unknownPlaces: [],
		unknownAreas: [],
		notices: [],
		keywords: [],
		source: "fastpath",
		tokens: 0,
		mode: "mock",
	};
	return execute(db, ctx, nlu, {
		planId: `PL-${randomUUID()}`,
		userText: `[chọn] ${maskPhonesInText(label).slice(0, 200)}`,
		startedAt,
		selectedId,
		brief,
	});
}

/** Đọc lại hội thoại của phiên hiện tại (đã che số khi lưu). */
export async function history(db: Database) {
	const s = await currentSession(db);
	const rows = await db
		.select()
		.from(schema.messages)
		.where(eq(schema.messages.sessionId, s.id))
		.orderBy(schema.messages.id);
	return { session_id: s.id, messages: rows };
}

export type { BriefKey };

function modelNote(nlu: NluResult): string {
	const fromModel = nlu.modelSteps ?? [];
	const added = nlu.steps.filter((s) => !fromModel.includes(s));
	return `model: ${fromModel.join(", ") || "(không có bước)"}${added.length ? ` · code thêm: ${added.join(", ")}` : ""}`;
}
