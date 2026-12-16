import { describe, expect, it } from "vitest";

import {
	applyPatch,
	type BriefPatch,
	clearCriterion,
	compactBrief,
	confirmCriterion,
	emptyBrief,
	refreshStaleness,
	requiredMissing,
	resolveConflict,
	type SearchBrief,
} from "../src/brief";

const NOW = new Date("2026-12-16T10:00:00+07:00");
const ctx = { now: NOW, turn: 1 };
const apply = (b: SearchBrief, ...p: BriefPatch[]) => applyPatch(b, p, ctx);

describe("applyPatch", () => {
	it("user statement → confirmed with source and time", () => {
		const { brief } = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
			raw: "12 triệu",
		});
		expect(brief.budget_max).toMatchObject({
			value: 12_000_000,
			status: "confirmed",
			source: "user_said",
			set_at: NOW.toISOString(),
			turn: 1,
			raw: "12 triệu",
		});
	});

	it("model guess → inferred", () => {
		const { brief } = apply(emptyBrief(), {
			key: "bedrooms",
			value: 2,
			source: "model_inferred",
		});
		expect(brief.bedrooms.status).toBe("inferred");
	});

	it("inferred never upgrades to confirmed by another inference", () => {
		let b = apply(emptyBrief(), {
			key: "bedrooms",
			value: 2,
			source: "model_inferred",
		}).brief;
		b = apply(b, { key: "bedrooms", value: 2, source: "model_inferred" }).brief;
		b = apply(b, { key: "bedrooms", value: 2, source: "default" }).brief;
		expect(b.bedrooms.status).toBe("inferred");
	});

	it("inferred becomes confirmed only when the user repeats it", () => {
		const b = apply(emptyBrief(), {
			key: "bedrooms",
			value: 2,
			source: "model_inferred",
		}).brief;
		const r = apply(b, { key: "bedrooms", value: 2, source: "user_said" });
		expect(r.brief.bedrooms.status).toBe("confirmed");
		expect(r.events).toContainEqual({
			type: "confirmed_by_repeat",
			key: "bedrooms",
		});
	});

	it("a model guess never overwrites a confirmed value", () => {
		const b = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
		}).brief;
		const r = apply(b, {
			key: "budget_max",
			value: 15_000_000,
			source: "model_inferred",
		});
		expect(r.brief.budget_max).toMatchObject({
			value: 12_000_000,
			status: "confirmed",
		});
		expect(r.events[0]?.type).toBe("ignored_inferred_over_confirmed");
	});

	it("new user value that contradicts a confirmed one → conflict, old value kept", () => {
		const b = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
		}).brief;
		const r = apply(b, {
			key: "budget_max",
			value: 15_000_000,
			source: "user_said",
			raw: "15 củ",
		});
		expect(r.brief.budget_max.value).toBe(12_000_000);
		expect(r.brief.pending_conflict).toEqual({
			key: "budget_max",
			current: 12_000_000,
			proposed: 15_000_000,
			proposed_raw: "15 củ",
		});
	});

	it("explicit correction overwrites without conflict", () => {
		const b = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
		}).brief;
		const r = apply(b, {
			key: "budget_max",
			value: 15_000_000,
			source: "user_said",
			correction: true,
		});
		expect(r.brief.budget_max).toMatchObject({
			value: 15_000_000,
			status: "confirmed",
		});
		expect(r.brief.pending_conflict).toBeNull();
	});

	it("edits from the Brief screen or quick replies overwrite directly", () => {
		const b = apply(emptyBrief(), {
			key: "bedrooms",
			value: 2,
			source: "user_said",
		}).brief;
		expect(
			apply(b, { key: "bedrooms", value: 3, source: "user_edit" }).brief
				.bedrooms.value,
		).toBe(3);
		expect(
			apply(b, { key: "bedrooms", value: 1, source: "quick_reply" }).brief
				.bedrooms.value,
		).toBe(1);
	});

	it("array order does not create a fake conflict", () => {
		const b = apply(emptyBrief(), {
			key: "areas",
			value: ["Bình Thạnh", "Phú Nhuận"],
			source: "user_said",
		}).brief;
		const r = apply(b, {
			key: "areas",
			value: ["Phú Nhuận", "Bình Thạnh"],
			source: "user_said",
		});
		expect(r.brief.pending_conflict).toBeNull();
	});

	it("does not mutate the input brief", () => {
		const b = emptyBrief();
		apply(b, { key: "bedrooms", value: 2, source: "user_said" });
		expect(b.bedrooms.status).toBe("missing");
	});
});

describe("resolveConflict", () => {
	const withConflict = () => {
		const b = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
		}).brief;
		return apply(b, {
			key: "budget_max",
			value: 15_000_000,
			source: "user_said",
		}).brief;
	};
	it("choose proposed", () => {
		const b = resolveConflict(withConflict(), "proposed", ctx);
		expect(b.budget_max).toMatchObject({
			value: 15_000_000,
			status: "confirmed",
			source: "quick_reply",
		});
		expect(b.pending_conflict).toBeNull();
	});
	it("choose current", () => {
		const b = resolveConflict(withConflict(), "current", ctx);
		expect(b.budget_max.value).toBe(12_000_000);
		expect(b.pending_conflict).toBeNull();
	});
});

describe("confirm / clear", () => {
	it("confirmCriterion promotes inferred to confirmed, keeping the value", () => {
		const b = apply(emptyBrief(), {
			key: "pets",
			value: ["cat"],
			source: "model_inferred",
		}).brief;
		const c = confirmCriterion(b, "pets", ctx);
		expect(c.pets).toMatchObject({
			value: ["cat"],
			status: "confirmed",
			source: "user_edit",
		});
	});
	it("clearCriterion → missing and drops a related conflict", () => {
		let b = apply(emptyBrief(), {
			key: "budget_max",
			value: 12_000_000,
			source: "user_said",
		}).brief;
		b = apply(b, {
			key: "budget_max",
			value: 15_000_000,
			source: "user_said",
		}).brief;
		const c = clearCriterion(b, "budget_max");
		expect(c.budget_max.status).toBe("missing");
		expect(c.pending_conflict).toBeNull();
	});
});

describe("staleness", () => {
	const base = () =>
		applyPatch(
			emptyBrief(),
			[
				{ key: "budget_max", value: 12_000_000, source: "user_said" },
				{ key: "areas", value: ["Bình Thạnh"], source: "user_said" },
				{ key: "viewing_date", value: "2026-12-19", source: "user_said" },
			],
			ctx,
		).brief;

	it("budget goes stale after 14 days, areas do not", () => {
		const later = new Date(NOW.getTime() + 15 * 86_400_000);
		const b = refreshStaleness(base(), later);
		expect(b.budget_max.status).toBe("stale");
		expect(b.areas.status).toBe("confirmed");
	});

	it("nothing is stale within 14 days", () => {
		const b = refreshStaleness(
			base(),
			new Date(NOW.getTime() + 13 * 86_400_000),
		);
		expect(b.budget_max.status).toBe("confirmed");
	});

	it("new session makes viewing_* stale immediately, keeps the rest", () => {
		const b = refreshStaleness(base(), NOW, { newSession: true });
		expect(b.viewing_date.status).toBe("stale");
		expect(b.budget_max.status).toBe("confirmed");
		expect(b.viewing_date.value).toBe("2026-12-19");
	});

	it("user repeating a stale value confirms it again", () => {
		const b = refreshStaleness(base(), NOW, { newSession: true });
		const r = apply(b, {
			key: "viewing_date",
			value: "2026-12-26",
			source: "user_said",
		});
		expect(r.brief.viewing_date).toMatchObject({
			value: "2026-12-26",
			status: "confirmed",
		});
		expect(r.brief.pending_conflict).toBeNull();
	});
});

describe("helpers", () => {
	it("requiredMissing needs (areas or anchor_place) and budget_max", () => {
		expect(requiredMissing(emptyBrief())).toEqual(["areas", "budget_max"]);
		const b = apply(emptyBrief(), {
			key: "anchor_place",
			value: "P01",
			source: "user_said",
		}).brief;
		expect(requiredMissing(b)).toEqual(["budget_max"]);
	});

	it("compactBrief is short and only lists known values", () => {
		const b = applyPatch(
			emptyBrief(),
			[
				{
					key: "areas",
					value: ["Bình Thạnh", "Phú Nhuận"],
					source: "user_said",
				},
				{ key: "budget_max", value: 12_000_000, source: "user_said" },
				{ key: "pets", value: ["cat"], source: "model_inferred" },
			],
			ctx,
		).brief;
		expect(compactBrief(b)).toBe(
			"areas=Bình Thạnh,Phú Nhuận(c); budget_max=12000000(c); pets=cat(i)",
		);
		expect(compactBrief(emptyBrief())).toBe("(trống)");
	});
});
