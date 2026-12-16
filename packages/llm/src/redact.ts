import { maskPhonesInText } from "@hoanghuy-test-mid/core";

// Lớp redact cuối cùng cho mọi thứ có thể đi ra log, thông báo lỗi hoặc file export.

const KEY_PATTERNS: RegExp[] = [
	/Bearer\s+[A-Za-z0-9._\-~+/=]{6,}/gi,
	/\b(sk|pk|rk|gsk|xai|key)[-_][A-Za-z0-9_-]{8,}\b/gi,
	/\bAIza[0-9A-Za-z_-]{20,}\b/g,
	/(api[_-]?key|authorization|x-api-key)(["'\s:=]+)[^\s"',}]+/gi,
];

export function redact(
	text: string,
	secrets: (string | null | undefined)[] = [],
): string {
	let out = text;
	for (const s of secrets) {
		if (s && s.length >= 4) out = out.split(s).join("[REDACTED]");
	}
	for (const re of KEY_PATTERNS) {
		out = out.replace(re, (m, p1: string, p2: string) =>
			/^(api|authorization|x-api)/i.test(m) && p2 !== undefined
				? `${p1}${p2}[REDACTED]`
				: "[REDACTED]",
		);
	}
	return maskPhonesInText(out);
}

export type SafeError = {
	status: number | null;
	code: string;
	message: string;
};

/** Chuyển mọi lỗi thành object an toàn: chỉ status, mã, thông điệp đã redact và cắt ngắn. */
export function safeError(
	err: unknown,
	secrets: (string | null | undefined)[] = [],
): SafeError {
	const e = err as {
		statusCode?: unknown;
		status?: unknown;
		name?: unknown;
		message?: unknown;
		code?: unknown;
	};
	const status =
		typeof e?.statusCode === "number"
			? e.statusCode
			: typeof e?.status === "number"
				? e.status
				: null;
	const code =
		typeof e?.code === "string"
			? e.code
			: typeof e?.name === "string"
				? e.name
				: "Error";
	const raw = typeof e?.message === "string" ? e.message : String(err);
	return { status, code, message: redact(raw, secrets).slice(0, 300) };
}
