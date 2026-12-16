import { beforeEach, describe, expect, it } from "vitest";

import {
	CONFIRM_TTL_MS,
	ConfirmError,
	type ConfirmFailure,
	createConfirmGate,
	createMemoryConfirmStore,
	hashParams,
} from "../src/confirm";

const SECRET = "test-secret-0123456789abcdef";
const T0 = Date.parse("2026-12-16T10:00:00+07:00");
const ACTION = "book_viewing+send_msg";
const params = {
	listing_id: "L001",
	slot: "2026-12-19T09:00:00+07:00",
	message: "Chào anh Minh, em muốn xem nhà {thoi_gian}.",
	send_message: true,
};

async function rejects(p: Promise<unknown>, reason: ConfirmFailure) {
	await expect(p).rejects.toBeInstanceOf(ConfirmError);
	await expect(p).rejects.toMatchObject({ reason });
}

describe("confirm gate", () => {
	let store: ReturnType<typeof createMemoryConfirmStore>;
	let gate: ReturnType<typeof createConfirmGate>;

	beforeEach(() => {
		store = createMemoryConfirmStore();
		gate = createConfirmGate(store, SECRET);
	});

	const issue = () =>
		gate.issue({ userId: "R001", action: ACTION, params, now: T0 });
	const consume = (
		token: string,
		over: Partial<Parameters<typeof gate.consume>[0]> = {},
	) =>
		gate.consume({
			token,
			userId: "R001",
			action: ACTION,
			clientParams: params,
			now: T0 + 1000,
			...over,
		});

	it("issue does not execute anything, it only stores a pending record", async () => {
		const { record } = await issue();
		expect(record.usedAt).toBeNull();
		expect(store.all()).toHaveLength(1);
	});

	it("consumes once with the exact params and returns the stored params", async () => {
		const { token } = await issue();
		const r = await consume(token);
		expect(r.params).toEqual(params);
		expect(r.usedAt).toBe(T0 + 1000);
	});

	it("key order in params does not matter", async () => {
		const { token } = await issue();
		const reordered = {
			send_message: true,
			message: params.message,
			slot: params.slot,
			listing_id: "L001",
		};
		await expect(
			consume(token, { clientParams: reordered }),
		).resolves.toBeTruthy();
	});

	it("is single use", async () => {
		const { token } = await issue();
		await consume(token);
		await rejects(consume(token), "already_used");
	});

	it("parallel double submit executes only once", async () => {
		const { token } = await issue();
		const results = await Promise.allSettled([
			consume(token),
			consume(token),
			consume(token),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	});

	it.each([
		["different slot", { slot: "2026-12-19T15:00:00+07:00" }],
		["different listing", { listing_id: "L002" }],
		["edited message", { message: "khác" }],
		["send flag flipped", { send_message: false }],
		["extra field", { deposit_vnd: 5_000_000 }],
	])("rejects %s", async (_, change) => {
		const { token } = await issue();
		await rejects(
			consume(token, { clientParams: { ...params, ...change } }),
			"params_mismatch",
		);
	});

	it("rejects another user", async () => {
		const { token } = await issue();
		await rejects(consume(token, { userId: "R002" }), "wrong_user");
	});

	it("rejects another action with the same token", async () => {
		const { token } = await issue();
		await rejects(consume(token, { action: "deposit" }), "wrong_action");
	});

	it("expires after the TTL", async () => {
		const { token } = await issue();
		await rejects(consume(token, { now: T0 + CONFIRM_TTL_MS + 1 }), "expired");
	});

	it("rejects forged or malformed tokens", async () => {
		const { token, record } = await issue();
		await rejects(consume(`${record.id}.AAAA`), "bad_signature");
		await rejects(consume("not-a-token"), "malformed");
		await rejects(consume(`${token}.x`), "malformed");
		await rejects(
			consume(`00000000-0000-0000-0000-000000000000.${token.split(".")[1]}`),
			"not_found",
		);
	});

	it("a token signed with another secret is rejected", async () => {
		const other = createConfirmGate(store, "another-secret-0123456789");
		const { token } = await other.issue({
			userId: "R001",
			action: ACTION,
			params,
			now: T0,
		});
		await rejects(consume(token), "bad_signature");
	});

	it("tampering with the stored hash breaks the signature", async () => {
		const { token, record } = await issue();
		const evil = { ...params, slot: "2026-12-20T09:00:00+07:00" };
		const row = store.all().find((r) => r.id === record.id);
		if (row) row.paramsHash = hashParams(ACTION, evil);
		await rejects(consume(token, { clientParams: evil }), "bad_signature");
	});

	describe("revise (editing params on the card)", () => {
		it("old token dies, new token only accepts the new params", async () => {
			const { token: oldToken } = await issue();
			const edited = { ...params, slot: "2026-12-19T15:00:00+07:00" };
			const { token: newToken } = await gate.revise({
				token: oldToken,
				userId: "R001",
				params: edited,
				now: T0,
			});

			await rejects(consume(oldToken), "superseded");
			await rejects(consume(newToken), "params_mismatch");
			const r = await consume(newToken, { clientParams: edited });
			expect(r.params.slot).toBe("2026-12-19T15:00:00+07:00");
		});

		it("cannot revise someone else's card or a used card", async () => {
			const { token } = await issue();
			await rejects(
				gate.revise({ token, userId: "R002", params, now: T0 }),
				"wrong_user",
			);
			await consume(token);
			await rejects(
				gate.revise({ token, userId: "R001", params, now: T0 }),
				"already_used",
			);
		});
	});

	it("refuses a weak secret", () => {
		expect(() => createConfirmGate(store, "short")).toThrow();
	});
});
