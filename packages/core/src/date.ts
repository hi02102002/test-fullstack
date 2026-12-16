import { normalizeText } from "./text";
import { addDays, dowOf, vnDate, vnParts, ymd } from "./time";

export type DayPart = "morning" | "noon" | "afternoon" | "evening";

export type ParsedDateTime = {
	date: string | null;
	time: string | null;
	part: DayPart | null;
	/** Cách đã diễn giải, để hiện như một giả định. */
	rule: string | null;
	raw: string;
};

/** "này" mà hôm nay đã là ngày đó và đã quá giờ này thì nhảy sang tuần sau (D23). */
const SAME_DAY_CUTOFF_HOUR = 18;

const DOW_WORDS: Record<string, number> = {
	"2": 1,
	hai: 1,
	"3": 2,
	ba: 2,
	"4": 3,
	tư: 3,
	tu: 3,
	"5": 4,
	năm: 4,
	nam: 4,
	"6": 5,
	sáu: 5,
	sau: 5,
	"7": 6,
	bảy: 6,
	bay: 6,
};
const DOW_NAMES = [
	"chủ nhật",
	"thứ 2",
	"thứ 3",
	"thứ 4",
	"thứ 5",
	"thứ 6",
	"thứ 7",
];

const B = String.raw`(?<![\p{L}\d])`;
const E = String.raw`(?![\p{L}\d])`;
// "căn thứ 2", "tin thứ 3", "lựa chọn thứ hai" là số thứ tự, không phải thứ trong tuần; "xem nhà thứ 7" vẫn là ngày.
const WEEKDAY = String.raw`(?:thứ\s*(2|3|4|5|6|7|hai|ba|tư|năm|sáu|bảy)|t([2-7])|(chủ\s*nhật|cn))${E}`;
const WEEKDAY_RE = new RegExp(
	String.raw`${B}(?<!(?:căn|tin|(?<!xem\s{1,3})nhà|lựa chọn|phương án|cái|số)\s{1,3})${WEEKDAY}(?:\s*(tuần này|tuần sau|tuần tới|này))?`,
	"u",
);
// Số thứ tự không đi kèm "này/tuần sau": "căn thứ 7 tuần sau" là ngày.
const WEEKDAY_WITH_WEEK_RE = new RegExp(
	String.raw`${B}${WEEKDAY}\s*(tuần này|tuần sau|tuần tới|này)`,
	"u",
);
const WEEKEND_RE = new RegExp(
	String.raw`${B}cuối tuần${E}(?:\s*(này|sau|tới))?`,
	"u",
);
const TODAY_RE = new RegExp(String.raw`${B}(hôm nay|bữa nay|nay)${E}`, "u");
const TOMORROW_RE = new RegExp(String.raw`${B}(ngày mai|mai)${E}`, "u");
const NUM_WORDS: Record<string, number> = {
	một: 1,
	hai: 2,
	ba: 3,
	bốn: 4,
	năm: 5,
	sáu: 6,
	bảy: 7,
	tám: 8,
	chín: 9,
	mười: 10,
};
// "2 tháng sau", "3 ngày nữa", "nửa tháng nữa": cần "sau/nữa/tới" để không nhầm với "thuê 2 tháng".
const IN_RE = new RegExp(
	String.raw`${B}(\d{1,2}|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|nửa)\s*(ngày|tuần|tháng)\s*(sau|nữa|tới)${E}`,
	"u",
);
const MONTH_REL_RE = new RegExp(
	String.raw`${B}(?:(đầu|giữa|cuối)\s*)?tháng\s*(này|sau|tới)${E}`,
	"u",
);
const MONTH_NUM_RE = new RegExp(
	String.raw`${B}(đầu|giữa|cuối)\s*tháng\s*(\d{1,2})${E}`,
	"u",
);
const NEXT_WEEK_RE = new RegExp(String.raw`${B}tuần\s*(sau|tới)${E}`, "u");

const daysIn = (y: number, m: number) =>
	new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Cộng tháng, giữ ngày nếu được (31/1 + 1 tháng = 28/2). */
function addMonths(date: string, n: number): string {
	const [y, m, d] = date.split("-").map(Number) as [number, number, number];
	const total = y * 12 + (m - 1) + n;
	const ny = Math.floor(total / 12);
	const nm = (total % 12) + 1;
	return ymd(ny, nm, Math.min(d, daysIn(ny, nm)));
}
/** Ngày theo phần của tháng: đầu = 1, giữa = 15, cuối = ngày cuối. */
function dayOfMonth(y: number, m: number, part: string | undefined): string {
	const d = part === "cuối" ? daysIn(y, m) : part === "giữa" ? 15 : 1;
	return ymd(y, m, d);
}

const DAY_AFTER_RE = new RegExp(
	String.raw`${B}(ngày mốt|mốt|ngày kia)${E}`,
	"u",
);
const DMY_RE = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)/u;
const TIME_RE = new RegExp(
	String.raw`(?<![\d/])(\d{1,2})\s*(?::(\d{2})|(?:h|giờ|g)(?:\s*(\d{1,2}|rưỡi))?)${E}`,
	"u",
);
// "tối đa", "tối thiểu" là từ về tiền, không phải buổi tối.
const PART_RE = new RegExp(
	String.raw`${B}(sáng|trưa|chiều|tối)${E}(?!\s*(?:đa|thiểu))`,
	"u",
);
const PARTS: Record<string, DayPart> = {
	sáng: "morning",
	trưa: "noon",
	chiều: "afternoon",
	tối: "evening",
};

function mondayOf(date: string): string {
	const dow = dowOf(date);
	return addDays(date, dow === 0 ? -6 : 1 - dow);
}

const dmy = (date: string) => date.split("-").reverse().join("/");

/** Ngày gần nhất ≥ hôm nay có thứ = target. */
function upcoming(today: string, target: number, nowHour: number): string {
	const diff = (target - dowOf(today) + 7) % 7;
	if (diff === 0 && nowHour >= SAME_DAY_CUTOFF_HOUR) return addDays(today, 7);
	return addDays(today, diff);
}

/** Thứ = target của tuần ISO kế tiếp (thứ 2 → chủ nhật). */
function nextWeek(today: string, target: number): string {
	return addDays(mondayOf(today), 7 + (target === 0 ? 6 : target - 1));
}

function resolveDate(
	t: string,
	now: Date,
): Pick<ParsedDateTime, "date" | "rule"> {
	const today = vnDate(now);
	const hour = vnParts(now).hh;

	const wd = WEEKDAY_RE.exec(t) ?? WEEKDAY_WITH_WEEK_RE.exec(t);
	if (wd) {
		const target = wd[3] ? 0 : (DOW_WORDS[wd[1] ?? wd[2] ?? ""] ?? -1);
		if (target >= 0) {
			const mod = wd[4];
			const isNext = mod === "tuần sau" || mod === "tuần tới";
			const date = isNext
				? nextWeek(today, target)
				: upcoming(today, target, hour);
			const label = `${DOW_NAMES[target]}${isNext ? " tuần sau" : mod ? " này" : ""}`;
			return { date, rule: `"${label}" = ${dmy(date)}` };
		}
	}
	const we = WEEKEND_RE.exec(t);
	if (we) {
		const isNext = we[1] === "sau" || we[1] === "tới";
		const date = isNext ? nextWeek(today, 6) : upcoming(today, 6, hour);
		return { date, rule: `"cuối tuần" = thứ 7 ${dmy(date)}` };
	}
	const inN = IN_RE.exec(t);
	if (inN?.[1] && inN[2]) {
		const n =
			inN[1] === "nửa"
				? 0.5
				: /\d/.test(inN[1])
					? Number(inN[1])
					: (NUM_WORDS[inN[1]] ?? 0);
		const date =
			inN[2] === "tháng" && n >= 1
				? addMonths(today, n)
				: addDays(
						today,
						Math.round(
							n * (inN[2] === "ngày" ? 1 : inN[2] === "tuần" ? 7 : 30),
						),
					);
		return {
			date,
			rule: `"${inN[0]}" = ${dmy(date)} (tính từ hôm nay ${dmy(today)})`,
		};
	}
	const mr = MONTH_REL_RE.exec(t);
	if (mr) {
		const base =
			mr[2] === "này" ? today : addMonths(today.slice(0, 8) + "01", 1);
		const [y, m] = base.split("-").map(Number) as [number, number];
		let date = dayOfMonth(y, m, mr[1]);
		if (date < today) date = today;
		return { date, rule: `"${mr[0]}" = ${dmy(date)}` };
	}
	const mn = MONTH_NUM_RE.exec(t);
	if (mn?.[2]) {
		const m = Number(mn[2]);
		if (m >= 1 && m <= 12) {
			const p = vnParts(now);
			let date = dayOfMonth(p.y, m, mn[1]);
			if (date < today) date = dayOfMonth(p.y + 1, m, mn[1]);
			return { date, rule: `"${mn[0]}" = ${dmy(date)}` };
		}
	}
	if (NEXT_WEEK_RE.test(t)) {
		const date = nextWeek(today, 1);
		return { date, rule: `"tuần sau" = thứ 2 ${dmy(date)}` };
	}
	if (DAY_AFTER_RE.test(t))
		return {
			date: addDays(today, 2),
			rule: `"mốt" = ${dmy(addDays(today, 2))}`,
		};
	if (TOMORROW_RE.test(t))
		return {
			date: addDays(today, 1),
			rule: `"mai" = ${dmy(addDays(today, 1))}`,
		};
	if (TODAY_RE.test(t))
		return { date: today, rule: `"hôm nay" = ${dmy(today)}` };

	const dm = DMY_RE.exec(t);
	if (dm?.[1] && dm[2]) {
		const d = Number(dm[1]);
		const m = Number(dm[2]);
		if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
			const p = vnParts(now);
			let y = dm[3] ? Number(dm[3]) : p.y;
			let date = ymd(y, m, d);
			if (!dm[3] && date < today) {
				y += 1;
				date = ymd(y, m, d);
			}
			return { date, rule: dm[3] ? null : `"${dm[0]}" = ${dmy(date)}` };
		}
	}
	return { date: null, rule: null };
}

function resolveTime(t: string): Pick<ParsedDateTime, "time" | "part"> {
	const pm = PART_RE.exec(t);
	const part = pm?.[1] ? (PARTS[pm[1]] ?? null) : null;
	const tm = TIME_RE.exec(t);
	if (!tm?.[1]) return { time: null, part };
	let h = Number(tm[1]);
	const minStr = tm[2] ?? tm[3];
	const min = minStr === "rưỡi" ? 30 : Number(minStr ?? 0);
	if (h > 23 || min > 59) return { time: null, part };
	if ((part === "afternoon" || part === "evening") && h < 12) h += 12;
	if (part === "noon" && h < 6) h += 12;
	return {
		time: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
		part,
	};
}

/** Chuẩn hoá ngày giờ tiếng Việt theo đồng hồ giả lập (giờ VN). */
export function parseDateTime(input: string, now: Date): ParsedDateTime | null {
	const t = normalizeText(input);
	const d = resolveDate(t, now);
	const tm = resolveTime(t);
	if (!d.date && !tm.time && !tm.part) return null;
	return { ...d, ...tm, raw: input };
}

export function partRange(part: DayPart): [number, number] {
	switch (part) {
		case "morning":
			return [6, 12];
		case "noon":
			return [11, 14];
		case "afternoon":
			return [12, 18];
		case "evening":
			return [18, 22];
	}
}
