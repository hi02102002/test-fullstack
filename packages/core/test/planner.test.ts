import { describe, expect, it } from "vitest";

import { buildPlan, type Plan, topoLevels } from "../src/planner";

const NOW = new Date("2026-12-16T10:00:00+07:00");
const plan = (steps: string[], modelNlu = true) =>
	buildPlan({
		taskId: "T1",
		intent: "search_compare_book",
		steps,
		now: NOW,
		modelNlu,
	});
const byStep = (p: Plan, step: string) =>
	p.subtasks.find((t) => t.step === step);
const idOf = (p: Plan, step: string) => byStep(p, step)?.id;

const SAMPLE = [
	"search",
	"distance:P01",
	"rank:3",
	"compare:price,distance,size",
	"slots:2026-12-19",
	"draft_msg:viewing_request",
	"book_viewing",
	"send_msg",
];

describe("buildPlan: sample task", () => {
	const p = plan(SAMPLE);

	it("produces the DAG from ARCHITECTURE Appendix A", () => {
		expect(p.subtasks.map((t) => `${t.id}:${t.step}`)).toEqual([
			"S1:update_brief",
			"S2:update_brief",
			"S3:search",
			"S4:distance",
			"S5:rank",
			"S6:compare",
			"S7:slots",
			"S8:draft_msg",
			"S9:confirm_card",
			"S10:respond",
		]);
		const deps = Object.fromEntries(
			p.subtasks.map((t) => [t.id, t.depends_on.sort()]),
		);
		expect(deps).toEqual({
			S1: [],
			S2: ["S1"],
			S3: ["S2"],
			S4: ["S3"],
			S5: ["S4"],
			S6: ["S5"],
			S7: ["S5"],
			S8: ["S5"],
			S9: ["S7", "S8"],
			S10: ["S6", "S9"],
		});
	});

	it("only S1 (nlu) and the writer call a model", () => {
		const modelTasks = p.subtasks
			.filter((t) => t.budget.model_calls > 0)
			.map((t) => t.agent);
		expect(modelTasks).toEqual(["nlu", "writer"]);
		expect(p.subtasks.filter((t) => t.agent.startsWith("code:")).length).toBe(
			8,
		);
	});

	it("every subtask carries all required fields", () => {
		for (const t of p.subtasks) {
			expect(t.goal.length).toBeGreaterThan(10);
			expect(t.allowed_tools.length).toBeGreaterThan(0);
			expect(t.inputs.length).toBeGreaterThan(0);
			expect(t.output_schema).toBeTruthy();
			expect(t.done_when).toBeTruthy();
			expect(t.budget).toMatchObject({
				input_tokens: expect.any(Number),
				output_tokens: expect.any(Number),
				model_calls: expect.any(Number),
				timeout_ms: expect.any(Number),
			});
			expect(t.on_failure).toMatchObject({
				retries: expect.any(Number),
				fallback: expect.any(String),
			});
		}
	});

	it("book + send merge into one confirmation card that requires confirmation", () => {
		const card = byStep(p, "confirm_card");
		expect(card?.arg).toBe("book_viewing+send_msg");
		expect(card?.needs_confirmation).toBe(true);
		expect(card?.risk_tier).toBe("commit");
		expect(p.subtasks.filter((t) => t.needs_confirmation)).toHaveLength(1);
	});

	it("reports parallel groups, sync points and budget", () => {
		expect(p.parallel_groups).toContainEqual(["S6", "S7", "S8"]);
		expect(p.sync_points.sort()).toEqual(["S10", "S9"]);
		expect(p.total_budget).toMatchObject({
			tokens: 3000,
			degrade_at_ratio: 0.8,
			model_calls: 4,
		});
		expect(p.dropped_steps).toEqual([]);
		expect(() => topoLevels(p.subtasks)).not.toThrow();
	});

	it("does not hard-code listing ids", () => {
		expect(JSON.stringify(p)).not.toMatch(/"L\d{3}"/);
	});
});

describe("buildPlan: robustness", () => {
	it("drops steps outside the catalog and records them", () => {
		const p = plan(["search", "transfer_money", "deposit:5000000"]);
		expect(p.dropped_steps).toEqual(["transfer_money", "deposit:5000000"]);
		expect(p.subtasks.some((t) => t.step === ("deposit" as never))).toBe(false);
	});

	it("adds missing prerequisites (book without search → search + rank + slots)", () => {
		const p = plan(["book_viewing"]);
		expect(p.subtasks.map((t) => t.step)).toEqual([
			"update_brief",
			"update_brief",
			"search",
			"rank",
			"slots",
			"confirm_card",
			"respond",
		]);
		expect(byStep(p, "confirm_card")?.depends_on).toEqual([idOf(p, "slots")]);
	});

	it("send_msg alone still drafts first", () => {
		const p = plan(["select:2", "send_msg"]);
		const steps = p.subtasks.map((t) => t.step);
		expect(steps).toContain("draft_msg");
		expect(steps).toContain("select");
		expect(steps).not.toContain("rank");
		expect(byStep(p, "draft_msg")?.depends_on).toEqual([idOf(p, "select")]);
	});

	it("'có căn nào mới không' plan is model-free when NLU is regex", () => {
		const p = plan(["new_since_last", "rank:5"], false);
		expect(p.subtasks[0]?.agent).toBe("code:regex_nlu");
		expect(p.subtasks.every((t) => t.budget.model_calls === 0)).toBe(true);
		expect(p.subtasks.map((t) => t.step)).not.toContain("search");
	});

	it("is always a valid DAG for any combination of catalog steps", () => {
		const all = [
			"update_brief",
			"search",
			"rank",
			"compare",
			"distance",
			"new_since_last",
			"slots",
			"select",
			"draft_msg",
			"book_viewing",
			"send_msg",
			"ask",
		];
		for (let mask = 1; mask < 1 << all.length; mask += 37) {
			const steps = all.filter((_, i) => mask & (1 << i));
			const p = plan(steps);
			expect(() => topoLevels(p.subtasks)).not.toThrow();
			expect(p.subtasks.at(-1)?.step).toBe("respond");
		}
	});
});

describe("topoLevels", () => {
	it("detects cycles and unknown deps", () => {
		expect(() =>
			topoLevels([
				{ id: "A", depends_on: ["B"] },
				{ id: "B", depends_on: ["A"] },
			]),
		).toThrow(/cycle/);
		expect(() => topoLevels([{ id: "A", depends_on: ["Z"] }])).toThrow(
			/unknown/,
		);
	});
});
