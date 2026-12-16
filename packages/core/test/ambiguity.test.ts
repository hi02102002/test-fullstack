import { describe, expect, it } from "vitest";

import {
	type AmbiguityInput,
	budgetLevels,
	detectAmbiguities,
	pickQuestion,
} from "#/ambiguity";
import {
	applyPatch,
	type BriefPatch,
	emptyBrief,
	type SearchBrief,
} from "#/brief";

const ctx = { now: new Date("2026-12-16T10:00:00+07:00"), turn: 1 };
const brief = (...p: BriefPatch[]): SearchBrief =>
	applyPatch(emptyBrief(), p, ctx).brief;
const full = () =>
	brief(
		{ key: "areas", value: ["Bình Thạnh"], source: "user_said" },
		{ key: "budget_max", value: 12_000_000, source: "user_said" },
	);
const data = {
	areas: ["Bình Thạnh", "Phú Nhuận", "Quận 3", "Quận 7", "Gò Vấp"],
	prices: [8e6, 10e6, 11.5e6, 12e6, 15e6],
};
const run = (over: Partial<AmbiguityInput>) =>
	detectAmbiguities({ brief: full(), data, ...over });

describe("detectAmbiguities", () => {
	it("nothing to ask when everything is clear", () => {
		expect(run({})).toEqual([]);
		expect(pickQuestion(run({}))).toBeNull();
	});

	it("missing required criteria get quick replies from real data", () => {
		const list = detectAmbiguities({ brief: emptyBrief(), data });
		const areas = list.find((a) => a.key === "areas");
		expect(areas?.quick_replies.map((q) => q.label)).toEqual([
			"Bình Thạnh",
			"Phú Nhuận",
			"Quận 3",
			"Quận 7",
		]);
		const budget = list.find((a) => a.key === "budget_max");
		expect(budget?.quick_replies.map((q) => q.action)).toEqual([
			{ type: "set_brief", key: "budget_max", value: 10_000_000 },
			{ type: "set_brief", key: "budget_max", value: 11_500_000 },
			{ type: "set_brief", key: "budget_max", value: 12_000_000 },
		]);
	});

	it("budget conflict names both values", () => {
		const b = applyPatch(
			full(),
			[{ key: "budget_max", value: 15_000_000, source: "user_said" }],
			ctx,
		).brief;
		const q = pickQuestion(detectAmbiguities({ brief: b, data }));
		expect(q?.type).toBe("conflict");
		expect(q?.question).toContain("12 triệu");
		expect(q?.question).toContain("15 triệu");
		expect(q?.quick_replies.map((r) => r.action)).toEqual([
			{ type: "resolve_conflict", choice: "current" },
			{ type: "resolve_conflict", choice: "proposed" },
		]);
	});

	it("min > max is a conflict", () => {
		const b = applyPatch(
			full(),
			[{ key: "budget_min", value: 13_000_000, source: "user_said" }],
			ctx,
		).brief;
		expect(detectAmbiguities({ brief: b, data })[0]?.type).toBe("conflict");
	});

	it("missing viewing time asks with the real free slots", () => {
		const slots = ["2026-12-19T09:00:00+07:00", "2026-12-19T15:00:00+07:00"];
		const q = pickQuestion(
			run({
				commit: {
					listing: { id: "L1", title: "Căn A" },
					date: "2026-12-19",
					slots,
				},
			}),
		);
		expect(q?.type).toBe("missing_commit_param");
		expect(q?.quick_replies.map((r) => r.action)).toEqual(
			slots.map((slot) => ({ type: "choose_slot", slot })),
		);
		expect(q?.quick_replies[0]?.label).toBe("T7 19/12 09:00");
	});

	it("a single free slot does not need a question", () => {
		const list = run({
			commit: {
				listing: { id: "L1", title: "Căn A" },
				date: "2026-12-19",
				slots: ["2026-12-19T09:00:00+07:00"],
			},
		});
		expect(list).toEqual([]);
	});

	it("unclear reference lists the candidates", () => {
		const list = run({
			refs: [
				{
					raw: "căn đó",
					candidates: [
						{ id: "A", title: "Căn A" },
						{ id: "B", title: "Căn B" },
					],
				},
			],
		});
		expect(list[0]?.type).toBe("unclear_ref");
		expect(list[0]?.quick_replies).toHaveLength(2);
		expect(
			run({
				refs: [{ raw: "căn 2", candidates: [{ id: "B", title: "Căn B" }] }],
			}),
		).toEqual([]);
	});

	it("unclear reference: buttons use the distinguishing label; long phrases are cut at a word", () => {
		const T = "Căn hộ 2PN Phú Nhuận gần công viên Gia Định";
		const list = run({
			refs: [
				{
					raw: "căn hộ 2PN Phú Nhuận gần công viên Gia Định có ban công rộng và bếp riêng",
					candidates: [
						{ id: "L329", title: T, label: `${T} · 8,2 triệu` },
						{ id: "L257", title: T, label: `${T} · 9,5 triệu` },
					],
				},
			],
		});
		const labels = list[0]?.quick_replies.map((q) => q.label) ?? [];
		expect(new Set(labels).size).toBe(2);
		expect(list[0]?.question).toContain("…");
		expect(list[0]?.question).not.toMatch(/Gia Đ"/);
	});

	it("low intent confidence → unclear intent", () => {
		expect(run({ intent: { confidence: 0.4 } })[0]?.type).toBe(
			"unclear_intent",
		);
		expect(run({ intent: { confidence: 0.9 } })).toEqual([]);
	});
});

describe("pickQuestion", () => {
	it("asks exactly one question, by priority: conflict first", () => {
		const b = applyPatch(
			emptyBrief(),
			[
				{ key: "budget_max", value: 12_000_000, source: "user_said" },
				{ key: "budget_max", value: 15_000_000, source: "user_said" },
			],
			ctx,
		).brief;
		const list = detectAmbiguities({
			brief: b,
			data,
			intent: { confidence: 0.3 },
			commit: {
				listing: { id: "L1", title: "A" },
				date: null,
				slots: ["2026-12-19T09:00:00+07:00", "2026-12-19T15:00:00+07:00"],
			},
		});
		expect(list.length).toBeGreaterThan(2);
		expect(pickQuestion(list)?.type).toBe("conflict");
	});

	it("commit blocker beats missing criteria", () => {
		const list = detectAmbiguities({
			brief: brief({
				key: "areas",
				value: ["Bình Thạnh"],
				source: "user_said",
			}),
			data,
			commit: {
				listing: { id: "L1", title: "A" },
				date: null,
				slots: ["2026-12-19T09:00:00+07:00", "2026-12-19T15:00:00+07:00"],
			},
		});
		expect(pickQuestion(list)?.type).toBe("missing_commit_param");
	});

	it("ties broken by how many steps are blocked", () => {
		const list = detectAmbiguities({
			brief: emptyBrief(),
			data,
			blocks: { budget_max: 5, areas: 1 },
		});
		expect(pickQuestion(list)?.key).toBe("budget_max");
	});
});

describe("budgetLevels", () => {
	it("rounds percentiles to 500k and dedupes", () => {
		expect(budgetLevels([])).toEqual([]);
		expect(budgetLevels([10_100_000, 10_200_000, 10_300_000])).toEqual([
			10_000_000,
		]);
		expect(budgetLevels([6e6, 9e6, 12.2e6, 16e6, 20e6])).toEqual([
			9_000_000, 12_000_000, 16_000_000,
		]);
	});
});
