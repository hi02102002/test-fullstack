// Che số điện thoại VN. Bắt các dạng: 0901234567, 0901 234 567, 0901.234.567,
// 090-123-4567, +84 901 234 567, 84901234567, số bàn 028xxxxxxxx.
const SEP = String.raw`[\s.\-]?`;
const PHONE_SRC = String.raw`(?<![\d+])(?:\+\s?84|84|0)${SEP}(?:[35789](?:${SEP}\d){8}|2(?:${SEP}\d){9})(?!\d)`;

const phoneRe = () => new RegExp(PHONE_SRC, "g");

export function normalizePhone(raw: string): string {
	const digits = raw.replace(/\D/g, "");
	return digits.startsWith("84") ? `0${digits.slice(2)}` : digits;
}

/** Giữ 3 số đầu và 3 số cuối: 0901234567 → 090****567 */
export function maskPhone(raw: string): string {
	const d = normalizePhone(raw);
	if (d.length < 7) return "****";
	return `${d.slice(0, 3)}****${d.slice(-3)}`;
}

export function maskPhonesInText(text: string): string {
	return text.replace(phoneRe(), (m) => maskPhone(m));
}

export function containsPhone(text: string): boolean {
	return phoneRe().test(text);
}

/** Kiểm tra sâu trên mọi giá trị chuỗi của một object (dùng cho test và kiểm tra đầu ra). */
export function deepContainsPhone(value: unknown): boolean {
	if (typeof value === "string") return containsPhone(value);
	if (Array.isArray(value)) return value.some(deepContainsPhone);
	if (value && typeof value === "object")
		return Object.values(value).some(deepContainsPhone);
	return false;
}

export function deepMaskPhones<T>(value: T): T {
	if (typeof value === "string") return maskPhonesInText(value) as T;
	if (Array.isArray(value)) return value.map(deepMaskPhones) as T;
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([k, v]) => [k, deepMaskPhones(v)]),
		) as T;
	return value;
}

export type Role = "guest" | "renter" | "owner" | "system_model";
export type Viewer = { role: Role; id: string | null };

/** Chỉ owner của chính tin đăng mới thấy số đầy đủ. Model (system_model) không bao giờ thấy. */
export function canSeeFullPhone(viewer: Viewer, ownerId: string): boolean {
	return viewer.role === "owner" && viewer.id !== null && viewer.id === ownerId;
}
