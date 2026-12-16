export function normalizeText(s: string): string {
	return s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Bỏ dấu tiếng Việt để so khớp tên khu vực, địa điểm. */
export function fold(s: string): string {
	return normalizeText(s)
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.replace(/đ/g, "d");
}

export function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex khớp cả cụm từ, không dính chữ hoặc số liền kề ("quận 1" ≠ "quận 10"). */
export function phraseRegex(phrase: string, flags = "u"): RegExp {
	return new RegExp(
		`(?<![\\p{L}\\d])${escapeRegExp(phrase)}(?![\\p{L}\\d])`,
		flags,
	);
}
