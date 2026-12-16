import {
	createHash,
	createHmac,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";

// Cổng xác nhận cho hành động cam kết. Token gắn với đúng bộ tham số, chỉ dùng một lần,
// có hạn. Khi thực thi, server dùng params đã lưu, không dùng params client gửi lên.

export const CONFIRM_TTL_MS = 10 * 60_000;

export type PendingAction = {
	id: string;
	userId: string;
	action: string;
	params: Record<string, unknown>;
	paramsHash: string;
	expiresAt: number;
	usedAt: number | null;
	supersededBy: string | null;
};

export interface ConfirmStore {
	insert(record: PendingAction): Promise<void>;
	get(id: string): Promise<PendingAction | null>;
	/** Đánh dấu đã dùng một cách nguyên tử. Trả false nếu đã dùng hoặc đã bị thay thế. */
	markUsed(id: string, at: number): Promise<boolean>;
	supersede(id: string, byId: string): Promise<void>;
}

export type ConfirmFailure =
	| "malformed"
	| "not_found"
	| "bad_signature"
	| "wrong_user"
	| "wrong_action"
	| "params_mismatch"
	| "expired"
	| "superseded"
	| "already_used";

export class ConfirmError extends Error {
	constructor(public readonly reason: ConfirmFailure) {
		super(`confirmation rejected: ${reason}`);
	}
}

function canonicalValue(v: unknown): unknown {
	if (Array.isArray(v)) return v.map(canonicalValue);
	if (v && typeof v === "object") {
		return Object.fromEntries(
			Object.keys(v as Record<string, unknown>)
				.filter((k) => (v as Record<string, unknown>)[k] !== undefined)
				.sort()
				.map((k) => [k, canonicalValue((v as Record<string, unknown>)[k])]),
		);
	}
	if (typeof v === "string") return v.normalize("NFC");
	return v;
}

export function canonicalJson(v: unknown): string {
	return JSON.stringify(canonicalValue(v));
}

export function hashParams(
	action: string,
	params: Record<string, unknown>,
): string {
	return createHash("sha256")
		.update(`${action}|${canonicalJson(params)}`)
		.digest("hex");
}

function sign(
	secret: string,
	r: Pick<
		PendingAction,
		"id" | "userId" | "action" | "paramsHash" | "expiresAt"
	>,
) {
	return createHmac("sha256", secret)
		.update(`${r.id}|${r.userId}|${r.action}|${r.paramsHash}|${r.expiresAt}`)
		.digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

export type ConfirmGate = ReturnType<typeof createConfirmGate>;

export function createConfirmGate(
	store: ConfirmStore,
	secret: string,
	ttlMs = CONFIRM_TTL_MS,
) {
	if (secret.length < 16) throw new Error("confirm secret too short");

	async function issue(input: {
		userId: string;
		action: string;
		params: Record<string, unknown>;
		now: number;
	}): Promise<{ token: string; record: PendingAction }> {
		const record: PendingAction = {
			id: randomUUID(),
			userId: input.userId,
			action: input.action,
			params: canonicalValue(input.params) as Record<string, unknown>,
			paramsHash: hashParams(input.action, input.params),
			expiresAt: input.now + ttlMs,
			usedAt: null,
			supersededBy: null,
		};
		await store.insert(record);
		return { token: `${record.id}.${sign(secret, record)}`, record };
	}

	async function load(token: string): Promise<PendingAction> {
		const [id, sig, extra] = token.split(".");
		if (!id || !sig || extra !== undefined) throw new ConfirmError("malformed");
		const record = await store.get(id);
		if (!record) throw new ConfirmError("not_found");
		if (!safeEqual(sig, sign(secret, record)))
			throw new ConfirmError("bad_signature");
		return record;
	}

	/** Sửa tham số trên thẻ: huỷ token cũ, phát token mới cho bộ tham số mới. */
	async function revise(input: {
		token: string;
		userId: string;
		params: Record<string, unknown>;
		now: number;
	}) {
		const old = await load(input.token);
		if (old.userId !== input.userId) throw new ConfirmError("wrong_user");
		if (old.usedAt !== null) throw new ConfirmError("already_used");
		const next = await issue({
			userId: input.userId,
			action: old.action,
			params: input.params,
			now: input.now,
		});
		await store.supersede(old.id, next.record.id);
		return next;
	}

	/**
	 * Xác minh và tiêu thụ token. Trả về params ĐÃ LƯU; caller phải thực thi đúng các params này.
	 * `clientParams` là bộ tham số thẻ đang hiển thị; nó phải khớp hash đã ký.
	 */
	async function consume(input: {
		token: string;
		userId: string;
		action: string;
		clientParams: Record<string, unknown>;
		now: number;
	}): Promise<PendingAction> {
		const record = await load(input.token);
		if (record.userId !== input.userId) throw new ConfirmError("wrong_user");
		if (record.action !== input.action) throw new ConfirmError("wrong_action");
		if (
			!safeEqual(
				hashParams(input.action, input.clientParams),
				record.paramsHash,
			)
		)
			throw new ConfirmError("params_mismatch");
		if (record.supersededBy) throw new ConfirmError("superseded");
		if (record.usedAt !== null) throw new ConfirmError("already_used");
		if (input.now > record.expiresAt) throw new ConfirmError("expired");
		if (!(await store.markUsed(record.id, input.now)))
			throw new ConfirmError("already_used");
		return { ...record, usedAt: input.now };
	}

	return { issue, revise, consume };
}

export function createMemoryConfirmStore(): ConfirmStore & {
	all(): PendingAction[];
} {
	const rows = new Map<string, PendingAction>();
	return {
		async insert(r) {
			rows.set(r.id, { ...r });
		},
		async get(id) {
			const r = rows.get(id);
			return r ? { ...r } : null;
		},
		async markUsed(id, at) {
			const r = rows.get(id);
			if (!r || r.usedAt !== null || r.supersededBy) return false;
			r.usedAt = at;
			return true;
		},
		async supersede(id, byId) {
			const r = rows.get(id);
			if (r) r.supersededBy = byId;
		},
		all: () => [...rows.values()],
	};
}
