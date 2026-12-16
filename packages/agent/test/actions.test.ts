import { readFileSync } from "node:fs";

import { deepContainsPhone } from "@hoanghuy-test-mid/core";
import {
	createDb,
	loadData,
	newSession,
	resetAll,
	schema,
	setClock,
	setSettings,
} from "@hoanghuy-test-mid/db";
import { clearKey } from "@hoanghuy-test-mid/llm";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cancelCard, confirmCard, reviseCard } from "#/actions";
import { handleAction, handleMessage, type TurnResult } from "#/turn";

const TEST_DB_URL =
	process.env.TEST_AGENT_DATABASE_URL ??
	"postgresql://gofind:gofind@localhost:5434/gofind_test_agent";
const db = createDb({ DATABASE_URL: TEST_DB_URL });
const sample = JSON.parse(
	readFileSync(
		new URL("../../../data/sample-listings.json", import.meta.url),
		"utf8",
	),
);
const ASK =
	"Tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu nuôi mèo, đặt lịch xem căn tốt nhất thứ 7 này và soạn tin nhắn cho chủ nhà";

let reachable = true;
beforeAll(async () => {
	try {
		await db.execute("select 1");
	} catch {
		reachable = false;
	}
});
afterAll(async () => {
	await db.$client.end();
});
beforeEach(async (ctx) => {
	if (!reachable) ctx.skip();
	clearKey();
	await resetAll(db);
	await loadData(db, sample, "replace");
	await setClock(db, "2026-12-16T10:00");
	await setSettings(db, { taskId: "T5" });
});

async function getCard(): Promise<NonNullable<TurnResult["card"]>> {
	let r = await handleMessage(db, ASK);
	if (!r.card) {
		const qr = r.question?.quick_replies[0];
		if (!qr) throw new Error("no question");
		r = await handleAction(db, qr.action, qr.label);
	}
	if (!r.card) throw new Error("no card");
	return r.card;
}

const rows = async () => ({
	bookings: await db.select().from(schema.bookings),
	sent: await db.select().from(schema.sentMessages),
	audit: await db.select().from(schema.auditLog),
});

describe("confirm gate end-to-end", () => {
	it("executes exactly the confirmed params, fills the time, audits each action", async () => {
		const card = await getCard();
		expect((await rows()).bookings).toHaveLength(0);

		const r = await confirmCard(db, card.token, card.params);
		expect(r.ok).toBe(true);
		const { bookings, sent, audit } = await rows();
		expect(bookings).toHaveLength(1);
		expect(bookings[0]).toMatchObject({
			listingId: card.params.listing_id,
			slot: card.params.slot,
		});
		expect(sent).toHaveLength(1);
		expect(sent[0]?.body).not.toContain("{thoi_gian}");
		expect(audit.map((a) => a.action).sort()).toEqual([
			"book_viewing",
			"send_msg",
		]);
		expect(deepContainsPhone(audit)).toBe(false);
		expect(deepContainsPhone(sent)).toBe(false);

		// Khung giờ đã đặt không còn trống.
		const [l] = await db
			.select()
			.from(schema.listings)
			.where(eq(schema.listings.id, card.params.listing_id));
		expect(l?.viewingSlots).not.toContain(card.params.slot);
	});

	it("a token is single use", async () => {
		const card = await getCard();
		expect((await confirmCard(db, card.token, card.params)).ok).toBe(true);
		const again = await confirmCard(db, card.token, card.params);
		expect(again).toMatchObject({ ok: false });
		expect((await rows()).bookings).toHaveLength(1);
	});

	it("parallel double submit books only once", async () => {
		const card = await getCard();
		const results = await Promise.all(
			[1, 2, 3].map(() => confirmCard(db, card.token, card.params)),
		);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect((await rows()).bookings).toHaveLength(1);
	});

	it("tampered params are rejected and audited, nothing executed", async () => {
		const card = await getCard();
		const l = sample.listings.find(
			(x: { id: string }) => x.id === card.params.listing_id,
		);
		const other = l.viewing_slots.find(
			(s: string) =>
				s !== card.params.slot &&
				new Date(s) > new Date("2026-12-16T10:00:00+07:00"),
		);
		const tampered = {
			...card.params,
			...(other ? { slot: other } : { message: `${card.params.message} thêm` }),
		};
		const r = await confirmCard(db, card.token, tampered);
		expect(r).toMatchObject({ ok: false, reason: "params_mismatch" });
		const { bookings, audit } = await rows();
		expect(bookings).toHaveLength(0);
		expect(audit.some((a) => a.action === "confirm_rejected")).toBe(true);
	});

	it("editing on the card needs re-confirmation; old token dies", async () => {
		const card = await getCard();
		const edited = {
			...card.params,
			message: "Chào anh/chị, em xin hẹn xem nhà vào {thoi_gian} ạ.",
			send_message: true,
		};
		const rev = await reviseCard(db, card.token, edited);
		if (!rev.ok) throw new Error(rev.message);
		expect(rev.card.token).not.toBe(card.token);
		expect(rev.card.preview).not.toContain("{thoi_gian}");

		expect(await confirmCard(db, card.token, card.params)).toMatchObject({
			ok: false,
			reason: "superseded",
		});
		expect(await confirmCard(db, rev.card.token, card.params)).toMatchObject({
			ok: false,
			reason: "params_mismatch",
		});
		const ok = await confirmCard(db, rev.card.token, rev.card.params);
		expect(ok.ok).toBe(true);
		expect((await rows()).sent[0]?.body).toContain("em xin hẹn xem nhà");
	});

	it("revise rejects a slot that is not free", async () => {
		const card = await getCard();
		const r = await reviseCard(db, card.token, {
			...card.params,
			slot: "2026-12-19T03:00:00+07:00",
		});
		expect(r).toMatchObject({ ok: false, reason: "invalid_params" });
	});

	it("send_message=false books without sending", async () => {
		const card = await getCard();
		const rev = await reviseCard(db, card.token, {
			...card.params,
			send_message: false,
		});
		if (!rev.ok) throw new Error(rev.message);
		await confirmCard(db, rev.card.token, rev.card.params);
		const { bookings, sent, audit } = await rows();
		expect(bookings).toHaveLength(1);
		expect(sent).toHaveLength(0);
		expect(audit.filter((a) => a.action === "send_msg")).toHaveLength(0);
	});

	it("a guest cannot confirm even with a valid token", async () => {
		const card = await getCard();
		await setSettings(db, { role: "guest" });
		await newSession(db);
		const r = await confirmCard(db, card.token, card.params);
		expect(r).toMatchObject({ ok: false, reason: "forbidden_role" });
		expect((await rows()).bookings).toHaveLength(0);
	});

	it("cancelled cards cannot be confirmed", async () => {
		const card = await getCard();
		expect((await cancelCard(db, card.token)).ok).toBe(true);
		expect(await confirmCard(db, card.token, card.params)).toMatchObject({
			ok: false,
			reason: "superseded",
		});
	});

	it("confirming marks the plan step done", async () => {
		const card = await getCard();
		await confirmCard(db, card.token, card.params);
		const plans = await db.select().from(schema.plans);
		const last = plans.find(
			(p) =>
				p.status === "done" && JSON.stringify(p.state).includes("đã xác nhận"),
		);
		expect(last).toBeTruthy();
	});
});
