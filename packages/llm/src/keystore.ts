// API Key của giám khảo chỉ sống trong RAM của tiến trình backend (D5).
// Không ghi vào DB, file, log, cookie; không bao giờ trả về nguyên văn qua API.

type Secret = { baseURL: string; model: string; apiKey: string | null };

let current: Secret | null = null;

export type PublicModelConfig = {
	configured: boolean;
	baseURL: string | null;
	host: string | null;
	model: string | null;
	hasKey: boolean;
	keyMasked: string | null;
	mode: "live" | "mock";
};

export function maskKey(key: string): string {
	return key.length >= 8 ? `****${key.slice(-4)}` : "****";
}

export function normalizeBaseURL(raw: string): string {
	const url = new URL(raw.trim());
	if (url.protocol !== "https:" && url.protocol !== "http:")
		throw new Error("baseURL must be http(s)");
	if (url.username || url.password)
		throw new Error("baseURL must not contain credentials");
	url.hash = "";
	url.search = "";
	return url.toString().replace(/\/+$/, "");
}

export function setModelConfig(input: {
	baseURL: string;
	model: string;
	apiKey?: string | null;
}): PublicModelConfig {
	const baseURL = normalizeBaseURL(input.baseURL);
	const model = input.model.trim();
	if (!model) throw new Error("model is required");
	// Không gửi khoá mới thì giữ khoá cũ, nhưng chỉ khi baseURL không đổi
	// (khoá chỉ được gửi tới đúng base URL mà giám khảo đã nhập cùng nó).
	const keepOld =
		input.apiKey === undefined && current?.baseURL === baseURL
			? current.apiKey
			: null;
	const apiKey = input.apiKey?.trim() || keepOld || null;
	current = { baseURL, model, apiKey };
	return publicConfig();
}

export function clearKey(): PublicModelConfig {
	if (current) current = { ...current, apiKey: null };
	return publicConfig();
}

export function publicConfig(): PublicModelConfig {
	if (!current)
		return {
			configured: false,
			baseURL: null,
			host: null,
			model: null,
			hasKey: false,
			keyMasked: null,
			mode: "mock",
		};
	return {
		configured: true,
		baseURL: current.baseURL,
		host: new URL(current.baseURL).host,
		model: current.model,
		hasKey: current.apiKey !== null,
		keyMasked: current.apiKey ? maskKey(current.apiKey) : null,
		mode: current.apiKey ? "live" : "mock",
	};
}

/** Chỉ dùng bên trong packages/llm. Không export ra ngoài package. */
export function readSecret(): Secret | null {
	return current;
}

/** Cho test. */
export function _resetKeyStore(): void {
	current = null;
}
