// Giờ Việt Nam: +07:00 cố định, không có giờ mùa hè.
export const VN_OFFSET_MS = 7 * 3_600_000;
export const DAY_MS = 86_400_000;

export type VnParts = {
	y: number;
	m: number;
	d: number;
	hh: number;
	mm: number;
	dow: number;
};

export function vnParts(date: Date): VnParts {
	const s = new Date(date.getTime() + VN_OFFSET_MS);
	return {
		y: s.getUTCFullYear(),
		m: s.getUTCMonth() + 1,
		d: s.getUTCDate(),
		hh: s.getUTCHours(),
		mm: s.getUTCMinutes(),
		dow: s.getUTCDay(),
	};
}

const pad = (n: number) => String(n).padStart(2, "0");

export function ymd(y: number, m: number, d: number): string {
	return `${y}-${pad(m)}-${pad(d)}`;
}

/** Ngày lịch VN (YYYY-MM-DD) của một thời điểm. */
export function vnDate(date: Date): string {
	const p = vnParts(date);
	return ymd(p.y, p.m, p.d);
}

function splitDate(date: string): [number, number, number] {
	const [y, m, d] = date.split("-").map(Number);
	return [y ?? 0, m ?? 1, d ?? 1];
}

export function addDays(date: string, n: number): string {
	const [y, m, d] = splitDate(date);
	const x = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
	return ymd(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
}

/** 0 = chủ nhật … 6 = thứ 7 */
export function dowOf(date: string): number {
	const [y, m, d] = splitDate(date);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function toVnIso(date: string, time = "00:00"): string {
	return `${date}T${time}:00+07:00`;
}

/** Chấp nhận "YYYY-MM-DD" (hiểu là 00:00 giờ VN) hoặc ISO đầy đủ. */
export function parseVn(s: string): Date {
	return new Date(s.includes("T") ? s : toVnIso(s));
}

export function daysBetween(from: Date, to: Date): number {
	return (to.getTime() - from.getTime()) / DAY_MS;
}

export function formatVnDateTime(iso: string): string {
	const p = vnParts(new Date(iso));
	const dows = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
	return `${dows[p.dow]} ${pad(p.d)}/${pad(p.m)} ${pad(p.hh)}:${pad(p.mm)}`;
}
