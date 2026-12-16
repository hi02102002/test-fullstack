import {
	type BriefKey,
	type BriefPatch,
	findAreas,
	findMoney,
	findPlace,
	fold,
	normalizeText,
	type PetKind,
	type Place,
	parseDateTime,
} from "@hoanghuy-test-mid/core";

// Pre-parse bằng code, chạy TRƯỚC model: tiền, ngày, khu vực, địa điểm, số phòng, thú nuôi, tham chiếu.
// Model không tự quy đổi tiền/ngày; những gì code hiểu chắc thì không cần gửi model.

export type Preparsed = {
	patches: BriefPatch[];
	/** Giả định đã dùng khi chuẩn hoá (vd: "thứ 7 này" = 19/12). */
	assumptions: string[];
	/** Giá trị mơ hồ cần hỏi lại (vd "tầm 10 củ"). */
	vague: {
		key: BriefKey;
		raw: string;
		options: { label: string; value: unknown }[];
	}[];
	/** Tham chiếu tới tin đang hiển thị: số thứ tự (1-based) hoặc "best". */
	ordinal: number | "best" | null;
	place: Place | null;
	/** Cụm địa điểm user nhắc mà không có trong dữ liệu. */
	unknownPlace: string | null;
	correction: boolean;
	cues: Cue[];
	/** Dấu hiệu đoán ("tới/gần X", "xem … thứ 7"): chỉ dùng ở mock/fallback, không bù vào kết quả của model. */
	guesses: Cue[];
	rankN: number | null;
	/** Quận/khu vực user nhắc mà dữ liệu chưa có tin nào (vd "quận 10"): nói rõ, không đổi Brief. */
	unknownAreas: string[];
	/** User muốn mua (GoFind chỉ hỗ trợ thuê). */
	wantsToBuy: boolean;
	/** Cụm địa danh sau "ở/tại/gần/đường/khu" (vd "phan xích long"); turn đối chiếu với tiêu đề/địa chỉ tin. */
	phrases: string[];
	/** Cụm sau "gần/quanh": nếu không khớp khu vực, địa điểm hay tin nào thì là địa điểm chưa có dữ liệu. */
	near: string[];
};

export type Cue =
	| "search"
	| "rank"
	| "compare"
	| "distance"
	| "book"
	| "draft"
	| "send"
	| "new"
	| "select";

const CORRECTION_RE =
	/(đổi (thành|sang|lại)|đổi ý|nghĩ lại|thôi|sửa (lại|thành)|à không|chuyển sang|không phải|thay vì|giờ (lấy|tăng|giảm))/u;
const WORD_NUM: Record<string, number> = {
	một: 1,
	nhất: 1,
	hai: 2,
	ba: 3,
	bốn: 4,
	tư: 4,
	năm: 5,
	sáu: 6,
	bảy: 7,
	tám: 8,
	chín: 9,
	mười: 10,
};

const CUES: [Cue, RegExp][] = [
	["new", /có (căn|tin|nhà)( nào)? mới|căn mới|tin mới/u],
	[
		"search",
		/(tìm|kiếm|kiem|tim|lọc|có căn nào|còn căn nào|gợi ý|cần thuê|muốn thuê|thuê|muốn xem căn|xem căn|xem các căn|xem nhà ở)/u,
	],
	[
		"rank",
		/(tốt nhất|ưng nhất|phù hợp nhất|top \d|chọn \d|\d căn|(hai|ba|bốn|năm) căn)/u,
	],
	["compare", /(so sánh|đối chiếu|khác nhau)/u],
	[
		"distance",
		/(quãng đường|khoảng cách|bao xa|mất bao lâu|cách .{1,30} bao)\s/u,
	],
	["book", /(đặt lịch|hẹn xem|xem nhà|đi xem|lịch xem|book)/u],
	["draft", /(soạn|viết|nháp|tin nhắn|nhắn cho|nhắn tin)/u],
	["send", /(gửi (tin|lời nhắn)|nhắn (cho|giúp)|gửi cho chủ)/u],
	["select", /(căn (thứ|số) ?\S+|căn (đầu|cuối|tốt nhất|này|đó|kia))/u],
];

function bedroomsOf(t: string): number | null {
	// "2pn", "2 phòng ngủ", và cách viết tắt "2p" (chỉ nhận 1–6 để không nhầm "10p" = 10 phút).
	const m =
		/(?<![\d.,])(\d+)\s*(?:pn|p\.n|phòng ngủ|phòng|p)(?![\p{L}\d])/u.exec(t);
	if (m?.[1] && Number(m[1]) >= 1 && Number(m[1]) <= 6) return Number(m[1]);
	const w = /(một|hai|ba|bốn) phòng ngủ/u.exec(t);
	return w?.[1] ? (WORD_NUM[w[1]] ?? null) : null;
}

function petsOf(t: string): PetKind[] | null {
	const pets: PetKind[] = [];
	if (/(mèo|meo)(?![\p{L}])/u.test(t)) pets.push("cat");
	if (/(chó|cún)(?![\p{L}])/u.test(t)) pets.push("dog");
	return pets.length ? pets : null;
}

function sizeOf(t: string): number | null {
	const m = /(\d{2,3})\s*(?:m2|m²|mét vuông)/u.exec(t);
	return m?.[1] ? Number(m[1]) : null;
}

function ordinalOf(t: string): number | "best" | null {
	if (
		/căn (tốt nhất|ưng nhất|đầu tiên|đầu)(?![\p{L}])|căn số 1(?!\d)|căn thứ nhất/u.test(
			t,
		)
	)
		return "best";
	const m = /căn (?:thứ|số) ?(\d+|hai|ba|bốn|năm|tư)(?![\p{L}\d])/u.exec(t);
	if (!m?.[1]) return null;
	return /\d/.test(m[1]) ? Number(m[1]) : (WORD_NUM[m[1]] ?? null);
}

function rankNOf(t: string): number | null {
	const m =
		/(?:top|chọn|lấy)?\s*(\d+|hai|ba|bốn|năm) căn (?:tốt|phù hợp|ưng|đẹp)/u.exec(
			t,
		) ?? /top (\d+)/u.exec(t);
	if (!m?.[1]) return null;
	return /\d/.test(m[1]) ? Number(m[1]) : (WORD_NUM[m[1]] ?? null);
}

/** Cụm "tới/đến/gần X" mà X không khớp place nào → nói rõ là chưa có dữ liệu (không đoán). */
function unknownPlaceOf(t: string, place: Place | null): string | null {
	if (place) return null;
	const m =
		/(?:quãng đường|khoảng cách|bao xa)[^.,;]*?(?:tới|đến|ra|vô|vào)\s+([^.,;]{2,40})/u.exec(
			t,
		);
	return m?.[1] ? m[1].replace(/\s+(rồi|và|với|nhé|nha).*$/u, "").trim() : null;
}

export function preparse(
	text: string,
	ctx: { now: Date; areas: string[]; places: Place[] },
): Preparsed {
	const t = normalizeText(text);
	const correction = CORRECTION_RE.test(t);
	const patches: BriefPatch[] = [];
	const assumptions: string[] = [];
	const vague: Preparsed["vague"] = [];
	const said = (p: Omit<BriefPatch, "source">) =>
		patches.push({
			...p,
			source: "user_said",
			...(correction ? { correction: true } : {}),
		} as BriefPatch);

	const areas = findAreas(t, ctx.areas);
	if (areas.length)
		said({ key: "areas", value: areas, raw: areas.join(", ") } as BriefPatch);

	for (const m of findMoney(t)) {
		if (m.kind === "range") {
			said({
				key: "budget_min",
				value: m.min as number,
				raw: m.raw,
			} as BriefPatch);
			said({
				key: "budget_max",
				value: m.max as number,
				raw: m.raw,
			} as BriefPatch);
		} else if (m.kind === "min") {
			said({
				key: "budget_min",
				value: m.min as number,
				raw: m.raw,
			} as BriefPatch);
		} else if (m.kind === "approx") {
			said({
				key: "budget_max",
				value: m.max as number,
				raw: m.raw,
			} as BriefPatch);
			assumptions.push(
				`"${m.raw}" → hiểu là tối đa ${(m.max as number).toLocaleString("vi-VN")} đ (±10%)`,
			);
			vague.push({
				key: "budget_max",
				raw: m.raw,
				options: [m.value as number, m.max as number].map((v) => ({
					label: `Tối đa ${(v / 1e6).toLocaleString("vi-VN")} triệu`,
					value: v,
				})),
			});
		} else {
			said({
				key: "budget_max",
				value: m.max as number,
				raw: m.raw,
			} as BriefPatch);
			if (m.kind === "exact")
				assumptions.push(`"${m.raw}" → hiểu là ngân sách tối đa`);
		}
		break;
	}

	const beds = bedroomsOf(t);
	if (beds !== null)
		said({ key: "bedrooms", value: beds, raw: String(beds) } as BriefPatch);
	const pets = petsOf(t);
	if (pets)
		said({ key: "pets", value: pets, raw: pets.join(",") } as BriefPatch);
	const size = sizeOf(t);
	if (size !== null)
		said({ key: "size_min", value: size, raw: `${size}m2` } as BriefPatch);

	const place = findPlace(t, ctx.places);
	if (place)
		said({
			key: "anchor_place",
			value: place.id,
			raw: place.name,
		} as BriefPatch);
	const unknownPlace = unknownPlaceOf(t, place);

	const dt = parseDateTime(t, ctx.now);
	const moveIn = /(dọn vào|chuyển vào|vào ở|nhận nhà)/u.test(t);
	if (dt) {
		if (dt.date)
			said({
				key: moveIn ? "move_in_date" : "viewing_date",
				value: dt.date,
				raw: dt.raw,
			} as BriefPatch);
		if (dt.time && !moveIn)
			said({ key: "viewing_time", value: dt.time, raw: dt.raw } as BriefPatch);
		else if (dt.part && !moveIn)
			said({ key: "viewing_time", value: dt.part, raw: dt.raw } as BriefPatch);
		if (dt.rule) assumptions.push(dt.rule);
	}

	const cues = CUES.filter(([, re]) => re.test(t)).map(([c]) => c);
	const guesses: Cue[] = [];
	// "xem căn … vào thứ 7": có "xem" kèm ngày xem cụ thể thì đoán là muốn đặt lịch.
	if (
		dt?.date &&
		!moveIn &&
		!cues.includes("book") &&
		/(?<![\p{L}])(xem|coi)(?![\p{L}])/u.test(t)
	)
		guesses.push("book");
	if (!cues.includes("distance") && /(tới|đến|gần)\s/u.test(t))
		guesses.push("distance");
	return {
		patches,
		assumptions,
		vague,
		ordinal: ordinalOf(t),
		place,
		unknownPlace,
		correction,
		cues,
		guesses,
		rankN: rankNOf(t),
		unknownAreas: unknownAreasOf(t, ctx),
		wantsToBuy: /(?<![\p{L}])mua(?![\p{L}])/u.test(t) && !/thuê/u.test(t),
		phrases: phrasesOf(t),
		near: phrasesOf(t, true),
	};
}

const PHRASE_STOP =
	/\s+(rồi|và|với|nhé|nha|nhá|giá|tối đa|tối thiểu|dưới|trên|khoảng|tầm|có|cho|vào|lúc|thứ|chủ nhật|ngày|mai|hôm|tuần|đi|không|ko|được|\d).*$/u;

function phrasesOf(t: string, nearOnly = false): string[] {
	const out: string[] = [];
	const re = nearOnly
		? /(?<![\p{L}])(?:gần|quanh)\s+([^,.;!?\n]{3,40})/gu
		: /(?<![\p{L}])(?:ở|tại|gần|đường|khu|quanh|khu vực)\s+([^,.;!?\n]{3,40})/gu;
	for (const m of t.matchAll(re)) {
		const p = (m[1] ?? "").replace(PHRASE_STOP, "").trim();
		if (p.length >= 3) out.push(p);
	}
	return [...new Set(out)];
}

/** "quận 10", "q.10" mà không có tin nào ở đó (và không phải tên một địa điểm mốc như "quận 1"). */
function unknownAreasOf(
	t: string,
	ctx: { areas: string[]; places: Place[] },
): string[] {
	const out: string[] = [];
	for (const m of t.matchAll(
		/(?<![\p{L}\d])(?:quận|q\.?)\s*(\d{1,2})(?!\d)/gu,
	)) {
		const name = `Quận ${m[1]}`;
		if (findAreas(name, ctx.areas).length) continue;
		if (findPlace(name, ctx.places)) continue;
		out.push(name);
	}
	return [...new Set(out)];
}

export function preparseSummary(p: Preparsed): string {
	const parts = p.patches.map(
		(x) =>
			`${x.key}=${Array.isArray(x.value) ? x.value.join(",") : String(x.value)}`,
	);
	if (p.ordinal !== null) parts.push(`ref=${p.ordinal}`);
	if (p.unknownPlace) parts.push(`unknown_place=${p.unknownPlace}`);
	return parts.join("; ") || "(none)";
}

export function isSearchKey(k: BriefKey): boolean {
	return [
		"areas",
		"budget_min",
		"budget_max",
		"bedrooms",
		"pets",
		"size_min",
		"anchor_place",
	].includes(k);
}

export { fold };
