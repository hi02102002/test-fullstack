import { normalizeText } from "./text";

export type MoneyKind = "max" | "min" | "range" | "approx" | "exact";

export type MoneyExpr = {
	kind: MoneyKind;
	min: number | null;
	max: number | null;
	/** Giá trị chính user nói (với range là null). */
	value: number | null;
	raw: string;
	index: number;
	ambiguous: boolean;
};

const UNITS: Record<string, number> = {
	tỷ: 1e9,
	tỉ: 1e9,
	tỏi: 1e9,
	ty: 1e9,
	triệu: 1e6,
	trieu: 1e6,
	tr: 1e6,
	củ: 1e6,
	cu: 1e6,
	nghìn: 1e3,
	nghin: 1e3,
	ngàn: 1e3,
	ngan: 1e3,
	k: 1e3,
};
const UNIT_SRC = Object.keys(UNITS)
	.sort((a, b) => b.length - a.length)
	.join("|");

// Phần lẻ sau đơn vị ("1 tỏi 2", "10 củ 5", "10tr5") không được là số đếm của thứ khác.
const NOT_COUNT_AFTER = String.raw`(?!\s*(?:phòng|pn|p\.n|m2|m²|người|tầng|wc|h(?!\p{L})|giờ|\/|[.,]\d|\d|${UNIT_SRC}))`;
const AMOUNT_SRC = String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_SRC})(?!\p{L})(?:\s*(\d{1,3})${NOT_COUNT_AFTER})?`;
const AMOUNT_RE = new RegExp(String.raw`(?<![\d.,])${AMOUNT_SRC}`, "gu");
const RANGE_RE = new RegExp(
	String.raw`(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:(${UNIT_SRC})(?!\p{L}))?\s*(?:-|–|đến|tới|den|toi)\s*${AMOUNT_SRC}`,
	"gu",
);
const BARE_RE =
	/(?<![\d.,])(\d{1,3}(?:[.,]\d{3}){2,}|\d{6,})(?![\d.,])\s*(?:đ|vnd|vnđ|đồng)?/gu;

const MAX_BEFORE = /(tối đa|dưới|không quá|ko quá|k quá|max|nhỏ hơn|<=?)\s*$/u;
const MIN_BEFORE = /(tối thiểu|ít nhất|trên|hơn|từ|min|lớn hơn|>=?)\s*$/u;
const APPROX_BEFORE = /(tầm|khoảng|cỡ|chừng|xấp xỉ|quanh|~)\s*$/u;
const MAX_AFTER = /^\s*(trở xuống|đổ lại|đổ xuống|là max|max)/u;
const MIN_AFTER = /^\s*(trở lên|đổ lên)/u;

function num(s: string): number {
	return Number(s.replace(",", "."));
}

function amountFrom(n: string, unit: string, rem?: string): number {
	const base = num(n) * (UNITS[unit] ?? 1);
	const extra = rem ? (Number(rem) / 10 ** rem.length) * (UNITS[unit] ?? 1) : 0;
	return Math.round(base + extra);
}

/** Một cụm tiền đơn: "10 củ", "1 tỏi 2", "11.5 triệu", "500k", "12.000.000". */
export function parseAmount(input: string): number | null {
	const t = normalizeText(input);
	AMOUNT_RE.lastIndex = 0;
	const m = AMOUNT_RE.exec(t);
	if (m?.[1] && m[2]) return amountFrom(m[1], m[2], m[3]);
	BARE_RE.lastIndex = 0;
	const b = BARE_RE.exec(t);
	if (b?.[1] && !/^0\d{8,}$/.test(b[1]))
		return Number(b[1].replace(/[.,]/g, ""));
	return null;
}

function classify(
	text: string,
	start: number,
	end: number,
	value: number,
	raw: string,
): MoneyExpr {
	const before = text.slice(Math.max(0, start - 20), start);
	const after = text.slice(end, end + 15);
	const base = { raw, index: start };
	if (MAX_BEFORE.test(before) || MAX_AFTER.test(after))
		return {
			...base,
			kind: "max",
			min: null,
			max: value,
			value,
			ambiguous: false,
		};
	if (MIN_BEFORE.test(before) || MIN_AFTER.test(after))
		return {
			...base,
			kind: "min",
			min: value,
			max: null,
			value,
			ambiguous: false,
		};
	if (APPROX_BEFORE.test(before))
		return {
			...base,
			kind: "approx",
			min: Math.round(value * 0.9),
			max: Math.round(value * 1.1),
			value,
			ambiguous: true,
		};
	return {
		...base,
		kind: "exact",
		min: null,
		max: value,
		value,
		ambiguous: false,
	};
}

/** Tìm mọi cụm tiền trong câu và phân loại tối đa / tối thiểu / khoảng / xấp xỉ. */
export function findMoney(input: string): MoneyExpr[] {
	const text = normalizeText(input);
	const out: MoneyExpr[] = [];
	const taken: Array<[number, number]> = [];
	const free = (s: number, e: number) =>
		taken.every(([a, b]) => e <= a || s >= b);

	for (const m of text.matchAll(RANGE_RE)) {
		const [raw, n1, u1, n2, u2, rem] = m;
		if (!n1 || !n2 || !u2) continue;
		const s = m.index ?? 0;
		const hi = amountFrom(n2, u2, rem);
		const lo = amountFrom(n1, u1 ?? u2);
		out.push({
			kind: "range",
			min: Math.min(lo, hi),
			max: Math.max(lo, hi),
			value: null,
			raw,
			index: s,
			ambiguous: false,
		});
		taken.push([s, s + raw.length]);
	}
	for (const m of text.matchAll(AMOUNT_RE)) {
		const [raw, n, u, rem] = m;
		const s = m.index ?? 0;
		if (!n || !u || !free(s, s + raw.length)) continue;
		out.push(classify(text, s, s + raw.length, amountFrom(n, u, rem), raw));
		taken.push([s, s + raw.length]);
	}
	for (const m of text.matchAll(BARE_RE)) {
		const [raw, n] = m;
		const s = m.index ?? 0;
		if (!n || /^0\d{8,}$/.test(n) || !free(s, s + raw.length)) continue;
		out.push(
			classify(text, s, s + raw.length, Number(n.replace(/[.,]/g, "")), raw),
		);
	}
	return out.sort((a, b) => a.index - b.index);
}

/** 11500000 → "11,5 triệu" */
export function formatVnd(n: number): string {
	const fmt = (x: number) =>
		String(Math.round(x * 100) / 100).replace(".", ",");
	if (n >= 1e9) return `${fmt(n / 1e9)} tỷ`;
	if (n >= 1e6) return `${fmt(n / 1e6)} triệu`;
	if (n >= 1e3) return `${fmt(n / 1e3)} nghìn`;
	return `${n} đ`;
}
