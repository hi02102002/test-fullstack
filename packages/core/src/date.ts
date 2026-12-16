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
