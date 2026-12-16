import { readFileSync } from "node:fs";

import {
	applyPatch,
	deepContainsPhone,
	emptyBrief,
} from "@hoanghuy-test-mid/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDb } from "../src";
import {
	createListingService,
	currentSession,
	getBrief,
	getSettings,
	loadData,
	markSeen,
	newSession,
	now,
	resetAll,
	saveBrief,
	seenState,
	setClock,
	setSettings,
} from "../src/repo";

// Test tích hợp với Postgres thật. Mặc định dùng DB test trong docker-compose (cổng 5434).
const TEST_DB_URL =
	process.env.TEST_DATABASE_URL ??
	"postgresql://gofind:gofind@localhost:5434/gofind_test";
const db = createDb({ DATABASE_URL: TEST_DB_URL });
const sample = JSON.parse(
	readFileSync(
		new URL("../../../data/sample-listings.json", import.meta.url),
		"utf8",
	),
);
const svc = createListingService(db);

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
	await resetAll(db);
	await loadData(db, sample, "replace");
	await setClock(db, "2026-12-16T10:00");
});

describe("loadData", () => {
	it("replace loads the file, marks duplicates and injection", async () => {
		const r = await loadData(db, sample, "replace");
		expect(r.listings.loaded).toBe(24);
		expect(r.total_listings).toBe(24);
		expect(r.duplicate_groups).toBe(2);
		expect(r.injection_flagged).toBeGreaterThanOrEqual(3);
	});

	it("append adds and overwrites by id; replace wipes first", async () => {
		const extra = {
			places: [],
			listings: [{ ...sample.listings[0], id: "X001", lat: 10.9, lng: 106.9 }],
		};
		const a = await loadData(db, extra, "append");
		expect(a.total_listings).toBe(25);
		const b = await loadData(db, extra, "replace");
		expect(b.total_listings).toBe(1);
		expect(await svc.places()).toEqual([]);
	});

	it("reports invalid rows without failing", async () => {
		const r = await loadData(
			db,
			{ listings: [{ id: "BAD" }, sample.listings[1]] },
			"append",
		);
		expect(r.listings.loaded).toBe(1);
		expect(r.listings.skipped[0]?.id).toBe("BAD");
	});
});

describe("ListingService masks phones by role", () => {
	it.each([
		{ role: "guest" as const, id: null },
		{ role: "renter" as const, id: "R001" },
		{ role: "owner" as const, id: "U999" },
		{ role: "system_model" as const, id: null },
	])("$role sees no full number anywhere", async (viewer) => {
		const all = await svc.all(viewer);
		expect(all).toHaveLength(24);
		expect(deepContainsPhone(all)).toBe(false);
	});

	it("owner sees full numbers only on their own listings", async () => {
		const owner = { role: "owner" as const, id: "U046" };
		const own = await svc.byId("L002", owner);
		const other = await svc.byId("L001", owner);
		expect(own?.contact.phone).toBe("0912345678");
		expect(own?.description).toContain("0912 345 678");
		expect(other?.contact.phone).toBe("090****567");
		expect((await svc.mine(owner)).map((l) => l.id)).toEqual(["L002"]);
	});

	it("removeSlot takes a booked slot out", async () => {
		expect(await svc.removeSlot("L001", "2026-12-19T09:00:00+07:00")).toBe(
			true,
		);
		const l = await svc.byId("L001", { role: "guest", id: null });
		expect(l?.viewing_slots).not.toContain("2026-12-19T09:00:00+07:00");
		expect(await svc.removeSlot("L001", "2026-12-19T09:00:00+07:00")).toBe(
			false,
		);
	});
});

describe("settings and clock", () => {
	it("clock is set in VN time and keeps running", async () => {
		const t = await now(db);
		expect(t.toISOString()).toMatch(/^2026-12-16T03:00/);
		await setClock(db, null);
		expect(Math.abs((await now(db)).getTime() - Date.now())).toBeLessThan(2000);
	});

	it("never stores anything looking like an API key", async () => {
		await setSettings(db, { taskId: "T1", role: "owner", ownerId: "U045" });
		const s = await getSettings(db);
		expect(s).toMatchObject({ taskId: "T1", role: "owner", ownerId: "U045" });
		expect(JSON.stringify(s)).not.toMatch(/key|sk-/i);
	});
});

describe("sessions", () => {
	const t = new Date("2026-12-16T10:00:00+07:00");
	const withBudget = () =>
		applyPatch(
			emptyBrief(),
			[
				{ key: "budget_max", value: 12_000_000, source: "user_said" },
				{ key: "viewing_date", value: "2026-12-19", source: "user_said" },
			],
			{ now: t, turn: 1 },
		).brief;

	it("new session keeps the renter brief, marks viewing_* stale, starts a fresh state", async () => {
		const s1 = await currentSession(db);
		await saveBrief(db, s1.viewer, s1.id, withBudget());
		await markSeen(db, "R001", ["L001", "L002"], t);

		const s2 = await newSession(db);
		expect(s2.id).not.toBe(s1.id);
		expect(s2.state.turn).toBe(0);
		const b = await getBrief(db, s2.viewer, s2.id, t);
		expect(b.budget_max).toMatchObject({
			value: 12_000_000,
			status: "confirmed",
		});
		expect(b.viewing_date.status).toBe("stale");
		expect((await seenState(db, "R001")).seen.size).toBe(2);
	});

	it("guest brief lives only in the session", async () => {
		await setSettings(db, { role: "guest" });
		const s1 = await newSession(db);
		await saveBrief(db, s1.viewer, s1.id, withBudget());
		expect((await getBrief(db, s1.viewer, s1.id, t)).budget_max.value).toBe(
			12_000_000,
		);
		const s2 = await newSession(db);
		expect(
			(await getBrief(db, s2.viewer, s2.id, t)).budget_max.value,
		).toBeNull();
	});

	it("reset wipes memory and logs but keeps listings", async () => {
		const s1 = await currentSession(db);
		await saveBrief(db, s1.viewer, s1.id, withBudget());
		const runBefore = (await getSettings(db)).runId;
		const s2 = await resetAll(db);
		expect(
			(await getBrief(db, s2.viewer, s2.id, t)).budget_max.value,
		).toBeNull();
		expect((await svc.all({ role: "guest", id: null })).length).toBe(24);
		expect((await getSettings(db)).runId).not.toBe(runBefore);
	});
});
