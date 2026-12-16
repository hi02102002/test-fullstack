import {
	applyPatch,
	type BriefEvent,
	type Distance,
	distancesTo,
	findPlace,
	fold,
	type Listing,
	nearestSlots,
	newSince,
	type Place,
	type Plan,
	parseDateTime,
	partRange,
	RANK_FORMULA,
	type RankedListing,
	type SearchBrief,
	type SearchResult,
	type Subtask,
	searchListings,
	slotsOn,
	topN,
	topoLevels,
	type Viewer,
	vnDate,
	vnParts,
} from "@hoanghuy-test-mid/core";
import { type Database, seenState } from "@hoanghuy-test-mid/db";
import type { CallSink } from "@hoanghuy-test-mid/llm";

import type { NluResult } from "./nlu";
import { confirmGate } from "./stores";
import { type Draft, TIME_PLACEHOLDER, writeDraft } from "./writer";

// Executor: chạy DAG theo tầng, các nhánh độc lập chạy song song, dừng ở cổng xác nhận,
// giữ ngân sách token (80% → writer dùng template, 100% → dừng), replan bằng code.

export type SubtaskStatus =
	| "pending"
	| "running"
	| "done"
	| "failed"
	| "skipped"
	| "awaiting_confirmation"
	| "degraded";

export type SubtaskState = {
	status: SubtaskStatus;
	tokens_used: number;
	token_budget: number;
	note?: string;
	started_at?: number;
	duration_ms?: number;
};

export type CompareRow = {
	listing_id: string;
	title: string;
	price_vnd: number;
	stale_price: boolean;
	straight_km: number | null;
	road_km_est: number | null;
	size_m2: number;
	pet_policy: string;
	score: number;
};

export type CardParams = {
	listing_id: string;
	slot: string;
	message: string;
	send_message: boolean;
};

export type ConfirmCard = {
	action: string;
	params: CardParams;
	token: string;
	expires_at: number;
	inferred_fields: string[];
	/** Các khung giờ còn trống của căn này, để sửa giờ ngay trên thẻ. */
	slot_options: string[];
	listing_title: string;
	owner_name: string;
};

export type Outputs = {
	brief: { brief: SearchBrief; events: BriefEvent[] };
	search: SearchResult & { source: "search" | "new" };
	distance: {
		place: Place | null;
		distances: Distance[];
		unknown: string | null;
	};
	rank: { top: RankedListing[]; pet_unknown_used: boolean; formula: string };
	select: {
		listing_id: string | null;
		candidates: { id: string; title: string }[];
	};
	compare: { rows: CompareRow[] };
	slots: {
		listing_id: string;
		date: string | null;
		slots: string[];
		chosen: string | null;
		needs_time_choice: boolean;
		fallback: string | null;
	};
	draft: Draft & { listing_id: string; reused: boolean };
	card: { card: ConfirmCard | null; blocked: string | null };
};

export type RunCtx = {
	db: Database;
	sink: CallSink;
	now: Date;
	viewer: Viewer;
	sessionId: string;
	runId: string;
	taskId: string;
	turn: number;
	plan: Plan;
	brief: SearchBrief;
	nlu: NluResult;
	/** Bản đã che số (viewer system_model). */
	listings: Listing[];
	places: Place[];
	shownIds: string[];
	selectedId: string | null;
	reuseDraft: {
		listing_id: string;
		text: string;
		questions: string[];
		degraded: boolean;
	} | null;
	tokensUsed: number;
	budget: number;
	degradeAt: number;
	replan: string | null;
	notes: string[];
	out: Partial<Outputs>;
	state: Record<string, SubtaskState>;
};

const byId = (rc: RunCtx) => new Map(rc.listings.map((l) => [l.id, l]));

export function criteria(b: SearchBrief) {
	return {
		areas: b.areas.value,
		budget_min: b.budget_min.value,
		budget_max: b.budget_max.value,
		bedrooms: b.bedrooms.value,
		pets: b.pets.value,
		size_min: b.size_min.value,
	};
}

function selectedListing(rc: RunCtx): Listing | null {
	const map = byId(rc);
	const id =
		rc.out.select?.listing_id ??
		rc.selectedId ??
		rc.out.rank?.top[0]?.listing.id ??
		null;
	return id ? (map.get(id) ?? null) : null;
}

function resolvePlace(rc: RunCtx, arg: string | null): Place | null {
	if (arg) {
		const byPid = rc.places.find((p) => p.id === arg);
		if (byPid) return byPid;
		const found = findPlace(arg, rc.places);
		if (found) return found;
	}
	const anchor = rc.brief.anchor_place.value;
	return anchor ? (rc.places.find((p) => p.id === anchor) ?? null) : null;
}

type Handler = (
	rc: RunCtx,
	t: Subtask,
) => Promise<{ status?: SubtaskStatus; tokens?: number; note?: string }>;

const handlers: Record<string, Handler> = {
	async update_brief(rc) {
		const { brief, events } = applyPatch(rc.brief, rc.nlu.patches, {
			now: rc.now,
			turn: rc.turn,
		});
		rc.brief = brief;
		rc.out.brief = { brief, events };
		return {};
	},

	async search(rc) {
		let r = searchListings(rc.listings, criteria(rc.brief));
		// Từ khoá địa danh (vd "phan xích long"): chỉ giữ tin có từ khoá trong tiêu đề/địa chỉ.
		const kws = rc.nlu.keywords.map(fold);
		if (kws.length) {
			const hit = (l: Listing) =>
				kws.some((k) => fold(`${l.title} ${l.address_hint}`).includes(k));
			const candidates = r.candidates.filter(hit);
			const pet_unknown = r.pet_unknown.filter(hit);
			if (candidates.length || pet_unknown.length) {
				r = { ...r, candidates, pet_unknown, count: candidates.length };
			} else {
				rc.notes.push(
					`Chưa có căn nào ở "${rc.nlu.keywords.join(", ")}" khớp các tiêu chí còn lại; mình hiện các căn khớp tiêu chí khác.`,
				);
			}
		}
		rc.out.search = { ...r, source: "search" };
		if (r.count === 0 && r.pet_unknown.length === 0) {
			rc.replan = "no_results";
			return { note: "0 kết quả → replan: hỏi nới tiêu chí" };
		}
		return { note: `${r.count} ứng viên` };
	},

	async new_since_last(rc) {
		const userId = rc.viewer.id;
		const { seen, lastSeenAt } = userId
			? await seenState(rc.db, userId)
			: { seen: new Set<string>(), lastSeenAt: null };
		const fresh = newSince(rc.listings, seen, lastSeenAt);
		const r = searchListings(fresh, criteria(rc.brief));
		rc.out.search = { ...r, source: "new" };
		return { note: `${r.count} tin mới khớp Brief` };
	},

	async distance(rc, t) {
		const place = resolvePlace(rc, t.arg);
		const pool = [
			...(rc.out.search?.candidates ?? []),
			...(rc.out.search?.pet_unknown ?? []),
		];
		if (!place) {
			const unknown = rc.nlu.unknownPlaces[0] ?? t.arg ?? null;
			rc.out.distance = { place: null, distances: [], unknown };
			return { note: `không có dữ liệu vị trí cho "${unknown ?? "?"}"` };
		}
		rc.out.distance = {
			place,
			distances: distancesTo(pool, place),
			unknown: null,
		};
		return { note: `tới ${place.name}` };
	},

	async rank(rc, t) {
		const s = rc.out.search;
		if (!s) return { status: "skipped", note: "không có kết quả tìm" };
		const n = Math.max(1, Math.min(10, Number(t.arg) || 3));
		const r = topN(s, n, {
			now: rc.now,
			distances: rc.out.distance?.distances ?? null,
		});
		rc.out.rank = { ...r, formula: RANK_FORMULA };
		return { note: `top ${r.top.length}` };
	},

	async select(rc, t) {
		const shown = rc.out.rank?.top.map((r) => r.listing.id) ?? rc.shownIds;
		const map = byId(rc);
		const arg = t.arg;
		let id: string | null = null;
		if (arg && map.has(arg)) id = arg;
		else if (arg === "best" || arg === "1") id = shown[0] ?? null;
		else if (arg && /^\d+$/.test(arg)) id = shown[Number(arg) - 1] ?? null;
		else if (rc.selectedId) id = rc.selectedId;
		const candidates = shown.flatMap((x) => {
			const l = map.get(x);
			return l ? [{ id: l.id, title: l.title }] : [];
		});
		rc.out.select = { listing_id: id, candidates: id ? [] : candidates };
		if (id) rc.selectedId = id;
		return id ? { note: id } : { note: "chưa rõ căn nào" };
	},

	async compare(rc) {
		const top = rc.out.rank?.top ?? [];
		const d = new Map(
			(rc.out.distance?.distances ?? []).map((x) => [x.listing_id, x]),
		);
		rc.out.compare = {
			rows: top.map((r) => ({
				listing_id: r.listing.id,
				title: r.listing.title,
				price_vnd: r.listing.price_vnd,
				stale_price: r.stale_price,
				straight_km: d.get(r.listing.id)?.straight_km ?? null,
				road_km_est: d.get(r.listing.id)?.road_km_est ?? null,
				size_m2: r.listing.size_m2,
				pet_policy: r.listing.pet_policy,
				score: r.score,
			})),
		};
		return {};
	},

	async slots(rc, t) {
		let listing = selectedListing(rc);
		if (!listing) return { status: "skipped", note: "chưa có căn được chọn" };
		const parsed = t.arg ? parseDateTime(t.arg, rc.now) : null;
		const date = parsed?.date ?? rc.brief.viewing_date.value ?? null;
		const time = rc.brief.viewing_time.value ?? null;
		let fallback: string | null = null;
		let slots = date
			? slotsOn(listing, date, rc.now)
			: nearestSlots(listing, rc.now, 3);

		if (date && slots.length === 0) {
			// Replan: cùng căn còn khung nào gần nhất? nếu không, chuyển sang căn kế tiếp trong top có khung đúng ngày.
			const near = nearestSlots(listing, rc.now, 3);
			const alt = (rc.out.rank?.top ?? [])
				.map((r) => r.listing)
				.find(
					(l) => l.id !== listing?.id && slotsOn(l, date, rc.now).length > 0,
				);
			if (near.length) {
				slots = near;
				fallback = `Căn "${listing.title}" không còn khung giờ trống ngày ${date.split("-").reverse().join("/")}; đây là các khung gần nhất.`;
			} else if (alt) {
				fallback = `Căn "${listing.title}" đã hết lịch xem; chuyển sang căn "${alt.title}" còn lịch ngày ${date.split("-").reverse().join("/")}.`;
				listing = alt;
				rc.selectedId = alt.id;
				slots = slotsOn(alt, date, rc.now);
			}
		}

		let chosen: string | null = null;
		if (time && slots.length) {
			chosen =
				slots.find((s) => {
					const p = vnParts(new Date(s));
					const hhmm = `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
					if (/^\d{2}:\d{2}$/.test(time)) return hhmm === time;
					const [a, b] = partRange(time as Parameters<typeof partRange>[0]);
					return p.hh >= a && p.hh < b;
				}) ?? null;
			const inPart =
				!/^\d{2}:\d{2}$/.test(time) &&
				slots.filter((s) => {
					const [a, b] = partRange(time as Parameters<typeof partRange>[0]);
					const h = vnParts(new Date(s)).hh;
					return h >= a && h < b;
				});
			if (inPart && inPart.length > 1) chosen = null;
		}
		// Fallback sang ngày khác = đổi điều user đã nói rõ → không tự chọn, phải hỏi (ma trận rủi ro × độ chắc).
		if (!chosen && slots.length === 1 && !fallback) chosen = slots[0] ?? null;
		rc.out.slots = {
			listing_id: listing.id,
			date,
			slots,
			chosen,
			needs_time_choice:
				!chosen &&
				(slots.length > 1 || (fallback !== null && slots.length > 0)),
			fallback,
		};
		if (fallback) rc.notes.push(fallback);
		return {
			note: `${slots.length} khung${chosen ? `, chọn ${chosen.slice(11, 16)}` : ""}`,
		};
	},

	async draft_msg(rc, t) {
		const listing = rc.out.slots
			? (byId(rc).get(rc.out.slots.listing_id) ?? null)
			: selectedListing(rc);
		if (!listing) return { status: "skipped", note: "chưa có căn được chọn" };
		if (rc.reuseDraft && rc.reuseDraft.listing_id === listing.id) {
			rc.out.draft = {
				...rc.reuseDraft,
				mode: "mock",
				tokens: 0,
				listing_id: listing.id,
				reused: true,
			};
			return { note: "dùng lại bản nháp (chỉ đổi giờ)" };
		}
		const degrade = rc.tokensUsed >= rc.budget * rc.degradeAt;
		const d = await writeDraft({
			listing,
			pets: rc.brief.pets.value,
			moveIn: rc.brief.move_in_date.value,
			purpose: t.arg ?? "viewing_request",
			degrade,
			callCtx: {
				runId: rc.runId,
				taskId: rc.taskId,
				sessionId: rc.sessionId,
				planId: rc.plan.plan_id,
				turn: rc.turn,
				agent: "writer",
				subtaskId: t.id,
				purpose: "draft_msg",
			},
			sink: rc.sink,
		});
		rc.out.draft = { ...d, listing_id: listing.id, reused: false };
		return {
			tokens: d.tokens,
			status: d.degraded ? "degraded" : "done",
			note: degrade
				? "≥80% ngân sách → template"
				: d.degraded
					? "model trả sai → template"
					: undefined,
		};
	},

	async confirm_card(rc, t) {
		const s = rc.out.slots;
		const listing = s
			? (byId(rc).get(s.listing_id) ?? null)
			: selectedListing(rc);
		const blocked = (why: string) => {
			rc.out.card = { card: null, blocked: why };
			return { status: "skipped" as const, note: why };
		};
		if (rc.viewer.role !== "renter" || !rc.viewer.id)
			return blocked(
				"Vai hiện tại không được đặt lịch; chuyển sang vai người thuê (renter).",
			);
		if (!listing) return blocked("Chưa xác định được căn để đặt lịch.");
		if (!s || s.slots.length === 0)
			return blocked(
				`Căn "${listing.title}" hiện không còn khung giờ xem nào.`,
			);
		if (s.needs_time_choice || !s.chosen) {
			rc.out.card = { card: null, blocked: null };
			return { status: "awaiting_confirmation", note: "chờ user chọn giờ" };
		}
		const actions = (t.arg ?? "book_viewing").split("+");
		const send = actions.includes("send_msg");
		const params: CardParams = {
			listing_id: listing.id,
			slot: s.chosen,
			message: send || rc.out.draft ? (rc.out.draft?.text ?? "") : "",
			send_message: send && Boolean(rc.out.draft?.text),
		};
		const action = "book_viewing+send_msg";
		const gate = confirmGate(rc.db, {
			sessionId: rc.sessionId,
			planId: rc.plan.plan_id,
		});
		const { token, record } = await gate.issue({
			userId: rc.viewer.id,
			action,
			params,
			now: rc.now.getTime(),
		});
		const inferred: string[] = [];
		if (s.slots.length === 1 && rc.brief.viewing_time.value === null)
			inferred.push("slot");
		if (
			rc.brief.viewing_date.status === "inferred" ||
			rc.brief.viewing_date.status === "stale"
		)
			inferred.push("slot");
		rc.out.card = {
			card: {
				action,
				params,
				token,
				expires_at: record.expiresAt,
				inferred_fields: [...new Set(inferred)],
				slot_options: nearestSlots(listing, rc.now, 12),
				listing_title: listing.title,
				owner_name: listing.contact.name,
			},
			blocked: null,
		};
		return {
			status: "awaiting_confirmation",
			note: "thẻ xác nhận đã tạo, CHƯA thực thi",
		};
	},

	async ask() {
		return {};
	},
	async respond() {
		return {};
	},
};

const SKIP_ON_NO_RESULTS = new Set([
	"distance",
	"rank",
	"compare",
	"select",
	"slots",
	"draft_msg",
	"confirm_card",
]);

export async function runPlan(rc: RunCtx): Promise<void> {
	const levels = topoLevels(rc.plan.subtasks);
	const byIdT = new Map(rc.plan.subtasks.map((t) => [t.id, t]));
	for (const level of levels) {
		await Promise.all(
			level.map(async (id) => {
				const t = byIdT.get(id);
				const st = rc.state[id];
				if (!t || !st || st.status !== "pending") return;
				if (t.step === "respond") {
					st.status = "done";
					return;
				}
				if (rc.tokensUsed >= rc.budget) {
					st.status = "skipped";
					st.note = "hết ngân sách token của nhiệm vụ";
					return;
				}
				if (rc.replan === "no_results" && SKIP_ON_NO_RESULTS.has(t.step)) {
					st.status = "skipped";
					st.note = "replan: không có kết quả";
					return;
				}
				const h = handlers[t.step];
				if (!h) {
					st.status = "skipped";
					st.note = "bước không có handler";
					return;
				}
				st.status = "running";
				st.started_at = Date.now();
				try {
					const r = await h(rc, t);
					st.tokens_used += r.tokens ?? 0;
					rc.tokensUsed += r.tokens ?? 0;
					st.status = r.status ?? "done";
					if (r.note) st.note = r.note;
				} catch (err) {
					st.status = "failed";
					st.note = err instanceof Error ? err.message.slice(0, 200) : "error";
				}
				st.duration_ms = Date.now() - (st.started_at ?? Date.now());
			}),
		);
	}
}

export function initState(plan: Plan): Record<string, SubtaskState> {
	return Object.fromEntries(
		plan.subtasks.map((t) => [
			t.id,
			{
				status: "pending" as SubtaskStatus,
				tokens_used: 0,
				token_budget: t.budget.input_tokens + t.budget.output_tokens,
			},
		]),
	);
}

/** Điền giờ vào tin nhắn khi thực thi / xem trước. */
export function fillTime(message: string, slotIso: string): string {
	const p = vnParts(new Date(slotIso));
	const dows = [
		"Chủ nhật",
		"Thứ 2",
		"Thứ 3",
		"Thứ 4",
		"Thứ 5",
		"Thứ 6",
		"Thứ 7",
	];
	const label = `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")} ${dows[p.dow]} ${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}`;
	return message.split(TIME_PLACEHOLDER).join(label);
}

export { vnDate };
