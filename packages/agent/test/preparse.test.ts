import type { Place } from "@hoanghuy-test-mid/core";
import { describe, expect, it } from "vitest";

import { fastPath, regexNlu } from "#/nlu";
import { preparse } from "#/preparse";

const NOW = new Date("2026-12-16T10:00:00+07:00");
const places: Place[] = [
	{
		id: "P01",
		name: "Chợ Bến Thành",
		aliases: ["quận 1", "q1"],
		lat: 10.7725,
		lng: 106.698,
	},
];
const ctx = {
	now: NOW,
	areas: ["Bình Thạnh", "Phú Nhuận", "Quận 3", "Quận 7"],
	places,
};
const SAMPLE =
	"Tìm cho mình căn thuê ở Bình Thạnh hoặc Phú Nhuận, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được. Chọn 3 căn tốt nhất, so sánh quãng đường tới quận 1, rồi đặt lịch xem căn tốt nhất vào thứ 7 này và soạn sẵn tin nhắn cho chủ nhà.";

const val = (p: ReturnType<typeof preparse>, k: string) =>
	p.patches.find((x) => x.key === k)?.value;

describe("preparse", () => {
	it("extracts every criterion of the sample task by code", () => {
		const p = preparse(SAMPLE, ctx);
		expect(val(p, "areas")).toEqual(["Bình Thạnh", "Phú Nhuận"]);
		expect(val(p, "budget_max")).toBe(12_000_000);
		expect(val(p, "bedrooms")).toBe(2);
		expect(val(p, "pets")).toEqual(["cat"]);
		expect(val(p, "anchor_place")).toBe("P01");
		expect(val(p, "viewing_date")).toBe("2026-12-19");
		expect(val(p, "viewing_time")).toBeUndefined(); // "tối đa" không phải buổi tối
		expect(p.patches.every((x) => x.source === "user_said")).toBe(true);
		expect(p.rankN).toBe(3);
		expect(p.cues).toEqual(
			expect.arrayContaining([
				"search",
				"rank",
				"compare",
				"distance",
				"book",
				"draft",
			]),
		);
		expect(p.assumptions.join(" ")).toContain("19/12/2026");
	});

	it("regex NLU builds the full step list for the sample task", () => {
		const r = regexNlu(preparse(SAMPLE, ctx));
		expect(r.steps).toEqual([
			"search",
			"distance:P01",
			"rank:3",
			"compare",
			"select:best",
			"slots",
			"book_viewing",
			"draft_msg",
			"send_msg",
		]);
		expect(r.intent).toBe("book");
	});

	it("approximate budgets are flagged vague with options", () => {
		const p = preparse("tầm 10 củ thôi", ctx);
		expect(val(p, "budget_max")).toBe(11_000_000);
		expect(p.vague[0]?.key).toBe("budget_max");
	});

	it("detects corrections", () => {
		expect(
			preparse("Mình nghĩ lại rồi, tối đa 15 triệu nha", ctx).correction,
		).toBe(true);
		expect(preparse("đổi ý, lấy Phú Nhuận thôi", ctx).correction).toBe(true);
		expect(preparse("tối đa 15 triệu nha", ctx).correction).toBe(false);
		const p = preparse("à không, đổi thành 15 triệu", ctx);
		expect(p.patches[0]).toMatchObject({
			key: "budget_max",
			value: 15_000_000,
			correction: true,
		});
	});

	it("unknown places are reported, never guessed", () => {
		const p = preparse("so sánh quãng đường tới Landmark 81", ctx);
		expect(p.place).toBeNull();
		expect(p.unknownPlace).toBe("landmark 81");
	});

	it("'2p' means 2 bedrooms; location phrases are captured; 'xem căn' is a search", () => {
		const p = preparse("tôi muốn xem căn 2p ở phan xích long", ctx);
		expect(val(p, "bedrooms")).toBe(2);
		expect(p.phrases).toEqual(["phan xích long"]);
		expect(p.cues).toContain("search");
		expect(val(preparse("đi 10p là tới", ctx), "bedrooms")).toBeUndefined();
	});

	it("'xem căn … vào thứ 7' is guessed as a viewing request (mock only); 'xem căn' without a date is not", () => {
		const p = preparse("tôi muốn xem căn ở văn thánh vào thứ 7", ctx);
		expect(val(p, "viewing_date")).toBe("2026-12-19");
		expect(p.guesses).toContain("book");
		expect(p.cues).not.toContain("book");
		expect(p.assumptions.join(" ")).toContain("19/12/2026");
		const g = (t: string) => preparse(t, ctx).guesses;
		expect(g("tôi muốn xem căn 2p ở phan xích long")).not.toContain("book");
		expect(g("dọn vào thứ 7 tuần sau, xem giúp căn nào hợp")).not.toContain(
			"book",
		);
	});

	it("ordinals and move-in dates", () => {
		expect(preparse("căn thứ 2 đi", ctx).ordinal).toBe(2);
		expect(preparse("căn số ba", ctx).ordinal).toBe(3);
		expect(preparse("lấy căn tốt nhất", ctx).ordinal).toBe("best");
		const p = preparse("dọn vào ngày 25/12", ctx);
		expect(val(p, "move_in_date")).toBe("2026-12-25");
		expect(val(p, "viewing_date")).toBeUndefined();
	});
});

describe("fastPath (0 token)", () => {
	const fp = (t: string, pending = false) =>
		fastPath(t, preparse(t, ctx), pending);
	it.each([
		"Có căn nào mới không?",
		"có căn mới không",
		"Còn căn nào mới không ạ",
	])("%s → new listings", (t) => {
		expect(fp(t)?.steps).toEqual(["new_since_last", "rank:5"]);
	});
	it("'Căn thứ 2 đi' → select:2", () => {
		expect(fp("Căn thứ 2 đi")?.steps).toEqual(["select:2"]);
	});
	it("'ok' only when a question is pending", () => {
		expect(fp("ok")).toBeNull();
		expect(fp("ok", true)?.intent).toBe("select");
	});
	it("longer sentences go to NLU", () => {
		expect(fp("có căn nào mới ở quận 7 không")).toBeNull();
	});
});
