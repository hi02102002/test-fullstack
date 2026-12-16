import type { BriefKey, SearchBrief } from "./brief";
import { requiredMissing } from "./brief";
import { shortText } from "./listings";
import { formatVnd } from "./money";
import { formatVnDateTime } from "./time";

// Phát hiện 5 loại chưa rõ và chọn đúng MỘT câu hỏi cho lượt này (ARCHITECTURE §3).
// Lựa chọn bấm nhanh mang hành động có cấu trúc, nên khi bấm thì không cần gọi NLU.

export type QuickAction =
	| { type: "set_brief"; key: BriefKey; value: unknown }
	| { type: "resolve_conflict"; choice: "current" | "proposed" }
	| { type: "choose_slot"; slot: string }
	| { type: "select_listing"; listing_id: string }
	| { type: "set_intent"; intent: string }
	| { type: "relax"; key: BriefKey; value: unknown };

export type QuickReply = { label: string; action: QuickAction };

export type AmbiguityType =
	| "conflict"
	| "missing_commit_param"
	| "missing_required"
	| "unclear_ref"
	| "unclear_intent"
	| "vague_value";

/** Thứ tự ưu tiên khi chọn câu hỏi (số nhỏ hỏi trước). */
export const PRIORITY: Record<AmbiguityType, number> = {
	conflict: 1,
	missing_commit_param: 2,
	missing_required: 3,
	unclear_ref: 4,
	unclear_intent: 5,
	vague_value: 6,
};

export type Ambiguity = {
	type: AmbiguityType;
	key?: string;
	/** Số bước trong plan đang bị chặn bởi chỗ chưa rõ này (dùng để phá hoà). */
	blocks: number;
	question: string;
	quick_replies: QuickReply[];
};

export type Question = Pick<
	Ambiguity,
	"type" | "question" | "quick_replies"
> & { key?: string };

export const INTENT_CONFIDENCE_MIN = 0.6;
const MAX_REPLIES = 4;

const LABELS: Record<BriefKey, string> = {
	areas: "khu vực",
	budget_min: "ngân sách tối thiểu",
	budget_max: "ngân sách tối đa",
	bedrooms: "số phòng ngủ",
	pets: "thú nuôi",
	size_min: "diện tích tối thiểu",
	anchor_place: "địa điểm mốc",
	move_in_date: "ngày dọn vào",
	viewing_date: "ngày xem nhà",
	viewing_time: "giờ xem nhà",
};

export function formatBriefValue(key: string, v: unknown): string {
	if (v === null || v === undefined) return "(chưa có)";
	if ((key === "budget_max" || key === "budget_min") && typeof v === "number")
		return formatVnd(v);
	if (key === "pets" && Array.isArray(v))
		return v
			.map((p) => (p === "cat" ? "mèo" : p === "dog" ? "chó" : p))
			.join(", ");
	if (key === "size_min") return `${v} m²`;
	if (key === "bedrooms") return `${v} phòng ngủ`;
	if (Array.isArray(v)) return v.join(", ");
	return String(v);
}

/** p25/p50/p75 làm mức ngân sách gợi ý, làm tròn 500 nghìn. */
export function budgetLevels(prices: number[]): number[] {
	if (prices.length === 0) return [];
	const s = [...prices].sort((a, b) => a - b);
	const at = (q: number) =>
		s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))] ?? 0;
	return [
		...new Set([0.25, 0.5, 0.75].map((q) => Math.round(at(q) / 5e5) * 5e5)),
	];
}

export type AmbiguityInput = {
	brief: SearchBrief;
	/** Dữ liệu thật để tạo lựa chọn bấm nhanh. */
	data: { areas: string[]; prices: number[] };
	intent?: {
		confidence: number;
		candidates?: { intent: string; label: string }[];
	} | null;
	refs?: {
		raw: string;
		candidates: { id: string; title: string; label?: string }[];
	}[];
	vague?: {
		key: BriefKey;
		raw: string;
		options: { label: string; value: unknown }[];
	}[];
	commit?: {
		listing: { id: string; title: string } | null;
		date: string | null;
		slots: string[];
		listingOptions?: { id: string; title: string; label?: string }[];
	} | null;
	/** Số bước bị chặn theo key (vd: { budget_max: 5 }). */
	blocks?: Partial<Record<string, number>>;
};

export function detectAmbiguities(input: AmbiguityInput): Ambiguity[] {
	const out: Ambiguity[] = [];
	const blocks = (k: string) => input.blocks?.[k] ?? 0;
	const { brief } = input;

	// 1. Mâu thuẫn: nêu cả hai giá trị.
	const c = brief.pending_conflict;
	if (c) {
		const cur = formatBriefValue(c.key, c.current);
		const pro = formatBriefValue(c.key, c.proposed);
		out.push({
			type: "conflict",
			key: c.key,
			blocks: blocks(c.key),
			question: `Trước đó bạn chốt ${LABELS[c.key]} là ${cur}, giờ bạn nói ${pro}. Mình dùng mức nào?`,
			quick_replies: [
				{
					label: `Giữ ${cur}`,
					action: { type: "resolve_conflict", choice: "current" },
				},
				{
					label: `Đổi thành ${pro}`,
					action: { type: "resolve_conflict", choice: "proposed" },
				},
			],
		});
	}
	const bmin = brief.budget_min.value;
	const bmax = brief.budget_max.value;
	if (bmin !== null && bmax !== null && bmin > bmax) {
		out.push({
			type: "conflict",
			key: "budget_min",
			blocks: blocks("budget_max"),
			question: `Ngân sách tối thiểu (${formatVnd(bmin)}) đang lớn hơn tối đa (${formatVnd(bmax)}). Bạn muốn tối đa là bao nhiêu?`,
			quick_replies: [bmin, Math.round((bmin * 1.2) / 5e5) * 5e5].map((v) => ({
				label: formatVnd(v),
				action: {
					type: "set_brief",
					key: "budget_max",
					value: v,
				} as QuickAction,
			})),
		});
	}

	// 2. Thiếu tham số làm tắc hành động cam kết.
	const cm = input.commit;
	if (cm) {
		if (!cm.listing && cm.listingOptions?.length) {
			out.push({
				type: "missing_commit_param",
				key: "listing",
				blocks: 1 + blocks("listing"),
				question: "Bạn muốn đặt lịch xem căn nào?",
				quick_replies: cm.listingOptions.slice(0, MAX_REPLIES).map((l) => ({
					label: l.label ?? l.title,
					action: { type: "select_listing", listing_id: l.id },
				})),
			});
		} else if (cm.listing && cm.slots.length > 1) {
			out.push({
				type: "missing_commit_param",
				key: "slot",
				blocks: 1 + blocks("slot"),
				question: `Căn "${cm.listing.title}" còn ${cm.slots.length} khung giờ${cm.date ? " trong ngày bạn chọn" : ""}. Bạn muốn xem lúc nào?`,
				quick_replies: cm.slots.slice(0, MAX_REPLIES).map((s) => ({
					label: formatVnDateTime(s),
					action: { type: "choose_slot", slot: s },
				})),
			});
		}
	}

	// 3. Thiếu tiêu chí bắt buộc.
	for (const key of requiredMissing(brief)) {
		if (key === "areas") {
			out.push({
				type: "missing_required",
				key,
				blocks: blocks(key),
				question: "Bạn muốn tìm ở khu vực nào?",
				quick_replies: input.data.areas.slice(0, MAX_REPLIES).map((a) => ({
					label: a,
					action: { type: "set_brief", key: "areas", value: [a] },
				})),
			});
		} else if (key === "budget_max") {
			out.push({
				type: "missing_required",
				key,
				blocks: blocks(key),
				question: "Ngân sách tối đa mỗi tháng của bạn là bao nhiêu?",
				quick_replies: budgetLevels(input.data.prices).map((v) => ({
					label: `Tối đa ${formatVnd(v)}`,
					action: { type: "set_brief", key: "budget_max", value: v },
				})),
			});
		}
	}

	// 4. Tham chiếu không rõ (0 hoặc >1 ứng viên).
	for (const r of input.refs ?? []) {
		if (r.candidates.length === 1) continue;
		out.push({
			type: "unclear_ref",
			key: r.raw,
			blocks: 1 + blocks(r.raw),
			question:
				r.candidates.length === 0
					? `Mình chưa rõ "${shortText(r.raw, 60)}" là căn nào. Bạn chọn giúp mình nhé?`
					: `"${shortText(r.raw, 60)}" là căn nào trong các căn vừa xem?`,
			quick_replies: r.candidates.slice(0, MAX_REPLIES).map((l) => ({
				label: l.label ?? l.title,
				action: { type: "select_listing", listing_id: l.id },
			})),
		});
	}

	// 5. Ý định mơ hồ.
	if (input.intent && input.intent.confidence < INTENT_CONFIDENCE_MIN) {
		out.push({
			type: "unclear_intent",
			blocks: 1,
			question: "Bạn muốn mình làm gì tiếp theo?",
			quick_replies: (input.intent.candidates ?? [])
				.slice(0, MAX_REPLIES)
				.map((i) => ({
					label: i.label,
					action: { type: "set_intent", intent: i.intent },
				})),
		});
	}

	// 6. Giá trị mơ hồ ("tầm 10 củ", "gần trung tâm" khi không khớp place).
	for (const v of input.vague ?? []) {
		out.push({
			type: "vague_value",
			key: v.key,
			blocks: blocks(v.key),
			question: `"${v.raw}" mình đang hiểu tạm. Bạn chọn mức cụ thể nhé?`,
			quick_replies: v.options.slice(0, MAX_REPLIES).map((o) => ({
				label: o.label,
				action: { type: "set_brief", key: v.key, value: o.value },
			})),
		});
	}
	return out;
}

/** Chọn đúng MỘT câu hỏi: ưu tiên theo loại, hoà thì chọn câu gỡ được nhiều bước nhất. */
export function pickQuestion(list: Ambiguity[]): Question | null {
	const best = [...list].sort(
		(a, b) => PRIORITY[a.type] - PRIORITY[b.type] || b.blocks - a.blocks,
	)[0];
	if (!best) return null;
	return {
		type: best.type,
		question: best.question,
		quick_replies: best.quick_replies,
		...(best.key ? { key: best.key } : {}),
	};
}
