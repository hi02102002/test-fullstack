import { randomUUID } from "node:crypto";

import { type RiskTier, requiresConfirmation, tierOf } from "./risk";

// Planner: biến danh sách bước nguyên tử (do NLU trả hoặc regex tạo) thành DAG đầy đủ.
// Mọi trường của subtask lấy từ CATALOG cố định, nên plan luôn hợp lệ và 0 token.

export type StepName =
	| "understand"
	| "update_brief"
	| "search"
	| "new_since_last"
	| "distance"
	| "rank"
	| "select"
	| "compare"
	| "slots"
	| "draft_msg"
	| "confirm_card"
	| "ask"
	| "respond";

/** Bước NLU được phép trả về (D8). book_viewing / send_msg gộp thành confirm_card (D15). */
export const NLU_STEPS = [
	"update_brief",
	"search",
	"rank",
	"compare",
	"distance",
	"new_since_last",
	"slots",
	"select",
	"draft_msg",
	"book_viewing",
	"send_msg",
	"ask",
] as const;
export type NluStep = (typeof NLU_STEPS)[number];

/** Dữ liệu mà các bước trao cho nhau. */
type Artifact =
	| "brief"
	| "candidates"
	| "distances"
	| "ranked"
	| "selected"
	| "comparison"
	| "slots"
	| "draft"
	| "card";

export type Budget = {
	input_tokens: number;
	output_tokens: number;
	model_calls: number;
	timeout_ms: number;
};
export type OnFailure = {
	retries: number;
	fallback: string;
	replan_if: string | null;
};

export type Subtask = {
	id: string;
	step: StepName;
	arg: string | null;
	goal: string;
	agent: string;
	allowed_tools: string[];
	inputs: string[];
	output_schema: string;
	depends_on: string[];
	done_when: string;
	budget: Budget;
	needs_confirmation: boolean;
	on_failure: OnFailure;
	risk_tier: RiskTier;
};

export type Plan = {
	plan_id: string;
	task_id: string;
	intent: string;
	created_at: string;
	total_budget: {
		tokens: number;
		model_calls: number;
		timeout_ms: number;
		degrade_at_ratio: number;
		on_exceed: "stop_remaining_and_report";
	};
	parallel_groups: string[][];
	sync_points: string[];
	risks: string[];
	replan_triggers: { when: string; do: string }[];
	dropped_steps: string[];
	subtasks: Subtask[];
};

const ZERO: Budget = {
	input_tokens: 0,
	output_tokens: 0,
	model_calls: 0,
	timeout_ms: 500,
};
const NO_RETRY: OnFailure = { retries: 0, fallback: "none", replan_if: null };

export const NLU_BUDGET: Budget = {
	input_tokens: 1200,
	output_tokens: 250,
	model_calls: 2,
	timeout_ms: 8000,
};
export const WRITER_BUDGET: Budget = {
	input_tokens: 600,
	output_tokens: 200,
	model_calls: 2,
	timeout_ms: 8000,
};
export const TASK_TOKEN_BUDGET = 3000;
export const DEGRADE_AT = 0.8;

type Entry = {
	agent: string;
	tools: string[];
	needs: Artifact[];
	optional?: Artifact[];
	produces: Artifact | null;
	goal: (arg: string | null) => string;
	output_schema: string;
	done_when: string;
	budget: Budget;
	on_failure: OnFailure;
	inputs?: (arg: string | null) => string[];
};

export const CATALOG: Record<StepName, Entry> = {
	understand: {
		agent: "nlu",
		tools: ["emit_nlu"],
		needs: [],
		produces: null,
		goal: () =>
			"Hiểu yêu cầu: trích thay đổi cho Brief, tham chiếu và danh sách bước trong catalog.",
		output_schema:
			"NluOutput{intent, intent_confidence, brief_patch[{key, raw, op}], refs[], steps[]}",
		done_when: "NluOutput.safeParse(out).success && out.steps.every(inCatalog)",
		budget: NLU_BUDGET,
		on_failure: {
			retries: 1,
			fallback: "regex_nlu",
			replan_if: "intent_confidence < 0.6 → ask unclear_intent",
		},
	},
	update_brief: {
		agent: "code:core/brief",
		tools: ["money.parse", "date.parse", "places.resolve", "brief.apply"],
		needs: [],
		produces: "brief",
		goal: () =>
			"Chuẩn hoá tiền, ngày, địa điểm và áp thay đổi vào Search Brief qua máy trạng thái.",
		output_schema:
			"{brief: SearchBrief, conflicts[], assumptions[], unknown_places[]}",
		done_when:
			"out.brief được validate && mọi patch đã được áp hoặc ghi lý do bỏ qua",
		budget: { ...ZERO, timeout_ms: 200 },
		on_failure: {
			retries: 0,
			fallback: "giữ Brief cũ, ghi assumption",
			replan_if: "conflicts.length > 0 → ask conflict (ưu tiên 1)",
		},
		inputs: () => ["$nlu.brief_patch", "brief", "clock_now"],
	},
	search: {
		agent: "code:core/listings",
		tools: [
			"listingService.query(viewer=system_model)",
			"listings.search",
			"listings.markStale",
		],
		needs: ["brief"],
		produces: "candidates",
		goal: () =>
			"Lọc tin active, không phải bản trùng phụ, khớp mọi tiêu chí cứng của Brief; gắn cờ giá cũ.",
		output_schema:
			"{candidates: ListingLite[], pet_unknown: ListingLite[], count, excluded_by: {criterion: count}}",
		done_when:
			"out.candidates.every(matchesHardCriteria && status==='active' && is_primary)",
		budget: ZERO,
		on_failure: {
			retries: 0,
			fallback: "none",
			replan_if:
				"out.count == 0 → ask nới tiêu chí (quick reply = excluded_by)",
		},
	},
	new_since_last: {
		agent: "code:core/listings",
		tools: [
			"listingService.query(viewer=system_model)",
			"listings.search",
			"listings.newSince",
		],
		needs: ["brief"],
		produces: "candidates",
		goal: () =>
			"Tìm tin khớp Brief mà user chưa xem hoặc đăng sau lần xem trước.",
		output_schema: "{candidates: ListingLite[], count, since: string|null}",
		done_when:
			"out.candidates.every(c => !seen.has(c.id) || c.posted_at > last_seen_at)",
		budget: ZERO,
		on_failure: {
			retries: 0,
			fallback: "none",
			replan_if:
				"out.count == 0 → báo không có tin mới, không hỏi lại tiêu chí",
		},
	},
	distance: {
		agent: "code:core/listings",
		tools: ["geo.haversine"],
		needs: ["candidates"],
		produces: "distances",
		goal: (a) =>
			`Tính khoảng cách ước tính (đường chim bay và ×1.3) từ từng ứng viên tới ${a ?? "địa điểm mốc"}.`,
		output_schema:
			"{distances: {listing_id, straight_km, road_km_est}[], place_id, note: 'ước tính'}",
		done_when: "out.distances.length === candidates.length",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: {
			retries: 0,
			fallback:
				"place không có trong dữ liệu → bỏ thành phần khoảng cách, báo 'chưa có dữ liệu vị trí'",
			replan_if: null,
		},
		inputs: (a) => ["$candidates", `place=${a ?? "brief.anchor_place"}`],
	},
	rank: {
		agent: "code:core/listings",
		tools: ["listings.rank", "listings.topN"],
		needs: ["candidates"],
		optional: ["distances"],
		produces: "ranked",
		goal: (a) =>
			`Xếp hạng ứng viên theo công thức D11 và lấy ${a ?? "3"} căn tốt nhất.`,
		output_schema: "{top: RankedListing[], formula, pet_unknown_used: boolean}",
		done_when:
			"out.top.length === min(N, candidates.count + pet_unknown.count) && sortedDesc(out.top.score)",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: {
			retries: 0,
			fallback: "none",
			replan_if: "candidates.count < N → hiện số đang có + gợi ý nới tiêu chí",
		},
	},
	select: {
		agent: "code:agent/select",
		tools: ["refs.resolve"],
		needs: [],
		optional: ["ranked"],
		produces: "selected",
		goal: (a) =>
			`Xác định căn user nhắc tới (${a ?? "tham chiếu"}) từ danh sách đang hiển thị.`,
		output_schema: "{listing_id: string|null, candidates: string[]}",
		done_when: "out.listing_id !== null || out.candidates.length !== 1",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: {
			retries: 0,
			fallback: "none",
			replan_if: "candidates.length != 1 → ask unclear_ref",
		},
		inputs: (a) => ["session.last_shown_ids", `ref=${a ?? "?"}`],
	},
	compare: {
		agent: "code:core/listings",
		tools: ["listings.compare"],
		needs: ["ranked"],
		optional: ["distances"],
		produces: "comparison",
		goal: (a) =>
			`Tạo bảng so sánh các căn top theo ${a ?? "giá, quãng đường, diện tích, thú nuôi, giá cũ"}.`,
		output_schema:
			"{rows: {listing_id, price_vnd, stale_price, straight_km, road_km_est, size_m2, pet_policy, score}[]}",
		done_when: "out.rows.length === ranked.top.length",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: NO_RETRY,
	},
	slots: {
		agent: "code:core/listings",
		tools: ["listingService.slots"],
		needs: ["selected"],
		produces: "slots",
		goal: (a) =>
			`Lấy các khung giờ xem còn trống của căn được chọn${a ? ` trong ngày ${a}` : ""}.`,
		output_schema:
			"{listing_id, date, slots: string[], chosen: string|null, needs_time_choice: boolean}",
		done_when: "out.slots.every(s => onDate(s, out.date) && s > clock_now)",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: {
			retries: 0,
			fallback:
				"slots rỗng → 3 khung gần nhất của căn, rồi tới căn kế tiếp trong top",
			replan_if: "slots rỗng cho mọi căn trong top",
		},
		inputs: (a) => [
			"$selected.listing_id",
			`date=${a ?? "brief.viewing_date"}`,
			"brief.viewing_time",
			"clock_now",
		],
	},
	draft_msg: {
		agent: "writer",
		tools: ["emit_draft"],
		needs: ["selected"],
		produces: "draft",
		goal: (a) =>
			`Soạn tin nhắn (${a ?? "viewing_request"}) gửi chủ nhà của căn được chọn, có placeholder {thoi_gian}.`,
		output_schema:
			"{text: string(≤600, chứa '{thoi_gian}'), questions_for_owner: string[]}",
		done_when:
			"out.text.includes('{thoi_gian}') && !containsPhone(out.text) && out.text.length <= 600",
		budget: WRITER_BUDGET,
		on_failure: {
			retries: 1,
			fallback: "template_draft (degraded=true)",
			replan_if: null,
		},
		inputs: (a) => [
			"$selected.{title, area, price_vnd, owner_display_name}",
			"brief.pets",
			`purpose=${a ?? "viewing_request"}`,
		],
	},
	confirm_card: {
		agent: "code:core/confirm",
		tools: ["confirm.issue", "ambiguity.pickQuestion"],
		needs: ["selected", "slots"],
		optional: ["draft"],
		produces: "card",
		goal: (a) =>
			`Tạo một thẻ xác nhận gộp (${a ?? "book_viewing"}); KHÔNG thực thi cho tới khi user bấm xác nhận.`,
		output_schema:
			"{card: {action, params: {listing_id, slot, message?, send_message: boolean}, token, expires_at, inferred_fields[]} | null, question: Question | null}",
		done_when:
			"(needs_time_choice ? out.question.type==='missing_commit_param' : out.card.token != null) && noCommitExecuted()",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: {
			retries: 0,
			fallback: "none",
			replan_if: "user sửa tham số trên thẻ → issue lại token",
		},
	},
	ask: {
		agent: "code:core/ambiguity",
		tools: ["ambiguity.detect", "ambiguity.pickQuestion"],
		needs: ["brief"],
		produces: null,
		goal: () =>
			"Chọn đúng một câu hỏi cho chỗ chưa rõ quan trọng nhất, kèm lựa chọn bấm nhanh từ dữ liệu thật.",
		output_schema: "{question: Question | null}",
		done_when:
			"out.question === null || out.question.quick_replies.length >= 0",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: NO_RETRY,
	},
	respond: {
		agent: "code:agent/respond",
		tools: ["respond.render"],
		needs: [],
		produces: null,
		goal: () =>
			"Ghép trả lời bằng template: kết quả, giả định đã dùng, tối đa một câu hỏi, các thẻ.",
		output_schema: "{text, cards[], quick_replies[], question_count: 0|1}",
		done_when: "out.question_count <= 1 && !deepContainsPhone(out)",
		budget: { ...ZERO, timeout_ms: 100 },
		on_failure: { retries: 0, fallback: "trả lời tối thiểu", replan_if: null },
		inputs: () => ["$depends_on.*", "brief.assumptions", "ambiguity.question"],
	},
};

/** Thứ tự chuẩn để nối phụ thuộc theo luồng dữ liệu. */
const ORDER: StepName[] = [
	"update_brief",
	"search",
	"new_since_last",
	"distance",
	"rank",
	"select",
	"compare",
	"slots",
	"draft_msg",
	"confirm_card",
	"ask",
	"respond",
];

type Parsed = { step: StepName; arg: string | null };

function parseSteps(raw: string[]): { steps: Parsed[]; dropped: string[] } {
	const steps: Parsed[] = [];
	const dropped: string[] = [];
	const commitActions: string[] = [];
	for (const r of raw) {
		const [name = "", ...rest] = r.trim().split(":");
		const arg = rest.length ? rest.join(":").trim() || null : null;
		if (name === "book_viewing" || name === "send_msg") {
			commitActions.push(name);
			continue;
		}
		if (!(NLU_STEPS as readonly string[]).includes(name)) {
			dropped.push(r);
			continue;
		}
		steps.push({ step: name as StepName, arg });
	}
	if (commitActions.length)
		steps.push({
			step: "confirm_card",
			arg: [...new Set(commitActions)].sort().join("+"),
		});
	return { steps, dropped };
}

/** Thêm bước tiền đề còn thiếu (vd: rank cần search, slots cần chọn căn). */
function withPrerequisites(steps: Parsed[]): Parsed[] {
	const has = (s: StepName) => steps.some((x) => x.step === s);
	const add = (s: Parsed) => {
		if (!has(s.step)) steps.push(s);
	};
	add({ step: "update_brief", arg: null });
	const needsCandidates = ["rank", "distance", "compare"].some((s) =>
		has(s as StepName),
	);
	if (needsCandidates && !has("search") && !has("new_since_last"))
		add({ step: "search", arg: null });
	if (has("compare")) add({ step: "rank", arg: "3" });
	const needsSelected = has("slots") || has("draft_msg") || has("confirm_card");
	if (needsSelected && !has("select") && !has("rank")) {
		add({ step: "search", arg: null });
		add({ step: "rank", arg: "3" });
	}
	if (has("confirm_card")) add({ step: "slots", arg: null });
	if (
		has("confirm_card") &&
		steps.find((s) => s.step === "confirm_card")?.arg?.includes("send_msg")
	)
		add({ step: "draft_msg", arg: "viewing_request" });
	add({ step: "respond", arg: null });
	return steps;
}

/** Bước nào cung cấp artifact cho bước sau. rank cũng cung cấp "selected" (căn #1) khi không có select. */
function providers(steps: Parsed[]): Map<Artifact, number> {
	const m = new Map<Artifact, number>();
	steps.forEach((s, i) => {
		const p = CATALOG[s.step].produces;
		if (p) m.set(p, i);
		if (s.step === "rank" && !steps.some((x) => x.step === "select"))
			m.set("selected", i);
	});
	return m;
}

export type BuildPlanInput = {
	taskId: string;
	intent: string;
	steps: string[];
	now: Date;
	/** false khi NLU chạy bằng regex (mock / đường nhanh): subtask đầu không gọi model. */
	modelNlu: boolean;
};

export function buildPlan(input: BuildPlanInput): Plan {
	const { steps: parsed, dropped } = parseSteps(input.steps);
	const steps = withPrerequisites(parsed).sort(
		(a, b) => ORDER.indexOf(a.step) - ORDER.indexOf(b.step),
	);
	const prov = providers(steps);

	const subtasks: Subtask[] = [];
	const nlu: Subtask = {
		id: "S1",
		step: "understand",
		arg: null,
		goal: "Hiểu yêu cầu: trích thay đổi cho Brief, tham chiếu và danh sách bước trong catalog.",
		agent: input.modelNlu ? "nlu" : "code:regex_nlu",
		allowed_tools: input.modelNlu ? ["emit_nlu"] : ["preparse", "regex_nlu"],
		inputs: [
			"user_message_masked",
			"brief_compact",
			"shown_listings_compact",
			"pending_question",
			"preparse",
		],
		output_schema:
			"NluOutput{intent, intent_confidence, brief_patch[{key, raw, op}], refs[], steps[]}",
		depends_on: [],
		done_when: "NluOutput.safeParse(out).success && out.steps.every(inCatalog)",
		budget: input.modelNlu ? NLU_BUDGET : { ...ZERO, timeout_ms: 200 },
		needs_confirmation: false,
		on_failure: input.modelNlu
			? {
					retries: 1,
					fallback: "regex_nlu",
					replan_if: "intent_confidence < 0.6 → ask unclear_intent",
				}
			: NO_RETRY,
		risk_tier: "read",
	};
	subtasks.push(nlu);

	const idOf = (i: number) => `S${i + 2}`;
	steps.forEach((s, i) => {
		const e = CATALOG[s.step];
		const deps = new Set<string>();
		for (const a of [...e.needs, ...(e.optional ?? [])]) {
			const p = prov.get(a);
			if (p !== undefined && p < i) deps.add(idOf(p));
		}
		if (s.step === "update_brief") deps.add("S1");
		else if (deps.size === 0 && s.step !== "respond")
			deps.add(idOf(steps.findIndex((x) => x.step === "update_brief")));
		if (s.step === "rank" && prov.has("distances")) {
			const p = prov.get("distances");
			if (p !== undefined && p < i) deps.add(idOf(p));
		}
		const action =
			s.step === "confirm_card" ? (s.arg ?? "book_viewing") : s.step;
		subtasks.push({
			id: idOf(i),
			step: s.step,
			arg: s.arg,
			goal: e.goal(s.arg),
			agent: e.agent,
			allowed_tools: e.tools,
			inputs:
				e.inputs?.(s.arg) ??
				[...e.needs, ...(e.optional ?? [])].map((a) => `$${a}`),
			output_schema: e.output_schema,
			depends_on: [...deps],
			done_when: e.done_when,
			budget: e.budget,
			needs_confirmation:
				s.step === "confirm_card" ||
				action.split("+").some(requiresConfirmation),
			on_failure: e.on_failure,
			risk_tier: s.step === "confirm_card" ? "commit" : tierOf(s.step),
		});
	});

	reduceTransitive(subtasks);

	// respond chờ mọi lá (bước không ai phụ thuộc).
	const respond = subtasks.find((t) => t.step === "respond");
	if (respond) {
		const used = new Set(subtasks.flatMap((t) => t.depends_on));
		respond.depends_on = subtasks
			.filter((t) => t !== respond && !used.has(t.id) && t.id !== "S1")
			.map((t) => t.id);
	}

	const order = topoLevels(subtasks);
	const parallel_groups = order.filter((lvl) => lvl.length > 1);
	const sync_points = subtasks
		.filter((t) => t.depends_on.length > 1)
		.map((t) => t.id);
	const modelCalls = subtasks.reduce((n, t) => n + t.budget.model_calls, 0);

	return {
		plan_id: `PL-${randomUUID()}`,
		task_id: input.taskId,
		intent: input.intent,
		created_at: input.now.toISOString(),
		total_budget: {
			tokens: TASK_TOKEN_BUDGET,
			model_calls: modelCalls,
			timeout_ms: 30_000,
			degrade_at_ratio: DEGRADE_AT,
			on_exceed: "stop_remaining_and_report",
		},
		parallel_groups,
		sync_points,
		risks: risksFor(subtasks),
		replan_triggers: [
			{
				when: "search.count == 0",
				do: "replace_downstream_with:ask_relax_criteria",
			},
			{
				when: "slots.slots.length == 0",
				do: "propose_nearest_slots_or_next_listing",
			},
			{
				when: "brief_changed_while_awaiting_confirmation",
				do: "invalidate_dependents_and_rerun",
			},
			{ when: "selected.status != 'active'", do: "reselect_from_top" },
		],
		dropped_steps: dropped,
		subtasks,
	};
}

function risksFor(ts: Subtask[]): string[] {
	const has = (s: StepName) => ts.some((t) => t.step === s);
	const r: string[] = [];
	if (has("search") || has("new_since_last"))
		r.push(
			"tin trùng làm kết quả lặp → dùng nhóm trùng tính lúc nạp",
			"giá cũ → nhãn + trừ điểm",
		);
	r.push("mô tả tin có chỉ dẫn lạ → không gửi model, chỉ gắn cờ");
	if (has("distance"))
		r.push("địa điểm không có trong dữ liệu → bỏ bước khoảng cách, nói rõ");
	if (has("slots"))
		r.push(
			"ngày đã chọn không còn khung giờ → replan",
			"thiếu giờ cụ thể → hỏi kèm các khung giờ thật",
		);
	if (has("draft_msg"))
		r.push("writer sai schema hoặc chạm 80% ngân sách → template");
	return r;
}

/** Bỏ phụ thuộc đã được bao bởi phụ thuộc khác (A→C thừa nếu đã có A→B→C). */
function reduceTransitive(ts: Subtask[]): void {
	const byId = new Map(ts.map((t) => [t.id, t]));
	const reach = (
		from: string,
		target: string,
		seen = new Set<string>(),
	): boolean => {
		for (const d of byId.get(from)?.depends_on ?? []) {
			if (d === target) return true;
			if (!seen.has(d)) {
				seen.add(d);
				if (reach(d, target, seen)) return true;
			}
		}
		return false;
	};
	for (const t of ts)
		t.depends_on = t.depends_on.filter(
			(d) => !t.depends_on.some((o) => o !== d && reach(o, d)),
		);
}

/** Sắp xếp topo theo tầng; ném lỗi nếu có chu trình hoặc phụ thuộc không tồn tại. */
export function topoLevels(
	ts: Pick<Subtask, "id" | "depends_on">[],
): string[][] {
	const ids = new Set(ts.map((t) => t.id));
	for (const t of ts)
		for (const d of t.depends_on)
			if (!ids.has(d)) throw new Error(`unknown dependency ${t.id} → ${d}`);
	const levels: string[][] = [];
	const done = new Set<string>();
	while (done.size < ts.length) {
		const lvl = ts
			.filter((t) => !done.has(t.id) && t.depends_on.every((d) => done.has(d)))
			.map((t) => t.id);
		if (lvl.length === 0) throw new Error("plan has a cycle");
		for (const id of lvl) done.add(id);
		levels.push(lvl);
	}
	return levels;
}
