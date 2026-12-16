import { canonicalJson } from "./confirm";
import { daysBetween } from "./time";

// Máy trạng thái Search Brief. Chỉ module này được ghi Brief; model chỉ đề xuất patch.

export type PetKind = "cat" | "dog";
export type BriefValues = {
	areas: string[];
	budget_min: number;
	budget_max: number;
	bedrooms: number;
	pets: PetKind[];
	size_min: number;
	anchor_place: string;
	move_in_date: string;
	viewing_date: string;
	viewing_time: string;
};
export type BriefKey = keyof BriefValues;
export const BRIEF_KEYS: BriefKey[] = [
	"areas",
	"budget_min",
	"budget_max",
	"bedrooms",
	"pets",
	"size_min",
	"anchor_place",
	"move_in_date",
	"viewing_date",
	"viewing_time",
];

export type CriterionStatus = "confirmed" | "inferred" | "missing" | "stale";
export type CriterionSource =
	"user_said" | "user_edit" | "quick_reply" | "model_inferred" | "default";

export type Criterion<T> = {
	value: T | null;
	status: CriterionStatus;
	source: CriterionSource | null;
	set_at: string | null;
	turn: number | null;
	raw?: string;
};

export type Conflict = {
	key: BriefKey;
	current: unknown;
	proposed: unknown;
	proposed_raw?: string;
};

export type SearchBrief = { [K in BriefKey]: Criterion<BriefValues[K]> } & {
	pending_conflict: Conflict | null;
};

export type BriefPatch = {
	[K in BriefKey]: {
		key: K;
		value: BriefValues[K];
		source: CriterionSource;
		raw?: string;
		/** User nói rõ là sửa ("đổi thành", "thôi lấy"): cho phép ghi đè giá trị đã confirmed. */
		correction?: boolean;
	};
}[BriefKey];

export type BriefEvent =
	| { type: "set"; key: BriefKey; status: CriterionStatus; value: unknown }
	| { type: "confirmed_by_repeat"; key: BriefKey }
	| { type: "conflict"; conflict: Conflict }
	| { type: "ignored_inferred_over_confirmed"; key: BriefKey; value: unknown };

export const STALE_AFTER_DAYS = 14;
const STALE_KEYS: BriefKey[] = [
	"budget_min",
	"budget_max",
	"viewing_date",
	"viewing_time",
];
const SESSION_SCOPED_KEYS: BriefKey[] = ["viewing_date", "viewing_time"];
const USER_SOURCES: CriterionSource[] = [
	"user_said",
	"user_edit",
	"quick_reply",
];
const EXPLICIT_SOURCES: CriterionSource[] = ["user_edit", "quick_reply"];

const missing = <T>(): Criterion<T> => ({
	value: null,
	status: "missing",
	source: null,
	set_at: null,
	turn: null,
});

export function emptyBrief(): SearchBrief {
	const b = Object.fromEntries(
		BRIEF_KEYS.map((k) => [k, missing()]),
	) as unknown as SearchBrief;
	b.pending_conflict = null;
	return b;
}

function same(a: unknown, b: unknown): boolean {
	const norm = (v: unknown) =>
		Array.isArray(v) ? [...v].map(String).sort() : v;
	return canonicalJson(norm(a)) === canonicalJson(norm(b));
}

type Ctx = { now: Date; turn: number | null };

export function applyPatch(
	brief: SearchBrief,
	patches: BriefPatch[],
	ctx: Ctx,
): { brief: SearchBrief; events: BriefEvent[] } {
	const next: SearchBrief = structuredClone(brief);
	const events: BriefEvent[] = [];
	const at = ctx.now.toISOString();

	for (const p of patches) {
		const cur = next[p.key] as Criterion<unknown>;
		const fromUser = USER_SOURCES.includes(p.source);
		const set = (status: CriterionStatus) => {
			(next[p.key] as Criterion<unknown>) = {
				value: p.value,
				status,
				source: p.source,
				set_at: at,
				turn: ctx.turn,
				...(p.raw ? { raw: p.raw } : {}),
			};
			events.push({ type: "set", key: p.key, status, value: p.value });
		};

		if (!fromUser) {
			// Model hoặc mặc định: không bao giờ ghi đè / nâng cấp giá trị user đã chốt.
			if (cur.status === "confirmed") {
				events.push({
					type: "ignored_inferred_over_confirmed",
					key: p.key,
					value: p.value,
				});
			} else {
				set("inferred");
			}
			continue;
		}

		if (cur.status === "confirmed" && !same(cur.value, p.value)) {
			if (p.correction || EXPLICIT_SOURCES.includes(p.source)) {
				set("confirmed");
				if (next.pending_conflict?.key === p.key) next.pending_conflict = null;
			} else {
				const conflict: Conflict = {
					key: p.key,
					current: cur.value,
					proposed: p.value,
					proposed_raw: p.raw,
				};
				next.pending_conflict = conflict;
				events.push({ type: "conflict", conflict });
			}
			continue;
		}

		if (cur.status === "inferred" && same(cur.value, p.value))
			events.push({ type: "confirmed_by_repeat", key: p.key });
		set("confirmed");
	}
	return { brief: next, events };
}

export function resolveConflict(
	brief: SearchBrief,
	choice: "current" | "proposed",
	ctx: Ctx,
): SearchBrief {
	const c = brief.pending_conflict;
	if (!c) return brief;
	const cleared: SearchBrief = {
		...structuredClone(brief),
		pending_conflict: null,
	};
	return applyPatch(
		cleared,
		[
			{
				key: c.key,
				value: choice === "current" ? c.current : c.proposed,
				source: "quick_reply",
			} as BriefPatch,
		],
		ctx,
	).brief;
}

/** User xác nhận một giá trị inferred/stale trên màn Brief (giữ nguyên giá trị). */
export function confirmCriterion(
	brief: SearchBrief,
	key: BriefKey,
	ctx: Ctx,
): SearchBrief {
	const cur = brief[key] as Criterion<unknown>;
	if (cur.value === null) return brief;
	return applyPatch(
		brief,
		[{ key, value: cur.value, source: "user_edit" } as BriefPatch],
		ctx,
	).brief;
}

export function clearCriterion(brief: SearchBrief, key: BriefKey): SearchBrief {
	const next = structuredClone(brief);
	(next[key] as Criterion<unknown>) = missing();
	if (next.pending_conflict?.key === key) next.pending_conflict = null;
	return next;
}

/** Đánh stale theo thời gian (D14); sang phiên mới thì viewing_* stale ngay. */
export function refreshStaleness(
	brief: SearchBrief,
	now: Date,
	opts: { newSession?: boolean } = {},
): SearchBrief {
	const next = structuredClone(brief);
	for (const key of BRIEF_KEYS) {
		const c = next[key] as Criterion<unknown>;
		if (c.value === null || c.status === "stale" || !c.set_at) continue;
		const old =
			daysBetween(new Date(c.set_at), now) > STALE_AFTER_DAYS &&
			STALE_KEYS.includes(key);
		const sessionEnded = opts.newSession && SESSION_SCOPED_KEYS.includes(key);
		if (old || sessionEnded) c.status = "stale";
	}
	return next;
}

export function requiredMissing(brief: SearchBrief): BriefKey[] {
	const out: BriefKey[] = [];
	if (brief.areas.value === null && brief.anchor_place.value === null)
		out.push("areas");
	if (brief.budget_max.value === null) out.push("budget_max");
	return out;
}

const STATUS_CODE: Record<CriterionStatus, string> = {
	confirmed: "c",
	inferred: "i",
	stale: "s",
	missing: "m",
};

/** Bản rút gọn gửi cho NLU: chỉ tiêu chí có giá trị, dạng key=value(c|i|s). */
export function compactBrief(brief: SearchBrief): string {
	const parts = BRIEF_KEYS.flatMap((k) => {
		const c = brief[k] as Criterion<unknown>;
		if (c.value === null) return [];
		const v = Array.isArray(c.value) ? c.value.join(",") : String(c.value);
		return [`${k}=${v}(${STATUS_CODE[c.status]})`];
	});
	if (brief.pending_conflict)
		parts.push(`conflict:${brief.pending_conflict.key}`);
	return parts.join("; ") || "(trống)";
}

export function briefValue<K extends BriefKey>(
	brief: SearchBrief,
	key: K,
): BriefValues[K] | null {
	return (brief[key] as Criterion<BriefValues[K]>).value;
}
