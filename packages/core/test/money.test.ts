import { describe, expect, it } from "vitest";

import { findMoney, formatVnd, parseAmount } from "../src/money";

describe("parseAmount", () => {
	it.each([
		["10 củ", 10_000_000],
		["10củ", 10_000_000],
		["12 triệu", 12_000_000],
		["12tr", 12_000_000],
		["11.5 triệu", 11_500_000],
		["11,5 triệu", 11_500_000],
		["10tr5", 10_500_000],
		["10 củ 5", 10_500_000],
		["1 tỏi 2", 1_200_000_000],
		["1 tỷ 2", 1_200_000_000],
		["1 tỷ 250", 1_250_000_000],
		["2 tỉ", 2_000_000_000],
		["500k", 500_000],
		["800 nghìn", 800_000],
		["12.000.000", 12_000_000],
		["12,000,000đ", 12_000_000],
		["11500000", 11_500_000],
		["12 TRIỆU", 12_000_000],
	])("%s → %d", (input, expected) => {
		expect(parseAmount(input)).toBe(expected);
	});

	it("returns null when there is no amount", () => {
		expect(parseAmount("2 phòng ngủ")).toBeNull();
		expect(parseAmount("thứ 7 này")).toBeNull();
	});

	it("does not treat a phone number as money", () => {
		expect(parseAmount("0901234567")).toBeNull();
	});
});

describe("findMoney", () => {
	it("does not swallow the bedroom count after an amount", () => {
		const [m] = findMoney("tối đa 12 triệu 2 phòng ngủ");
		expect(m?.max).toBe(12_000_000);
		expect(findMoney("12 triệu, 2pn")[0]?.max).toBe(12_000_000);
		expect(findMoney("12tr 2 phòng")[0]?.max).toBe(12_000_000);
	});

	it.each([
		["tối đa 12 triệu", "max", null, 12_000_000],
		["dưới 1 tỏi 2", "max", null, 1_200_000_000],
		["không quá 10 củ", "max", null, 10_000_000],
		["12 triệu trở xuống", "max", null, 12_000_000],
		["từ 8 triệu trở lên", "min", 8_000_000, null],
		["ít nhất 9tr", "min", 9_000_000, null],
		["ngân sách 12 triệu", "exact", null, 12_000_000],
	])("%s → %s", (input, kind, min, max) => {
		const [m] = findMoney(input);
		expect(m).toMatchObject({ kind, min, max });
	});

	it("approx gives ±10% and is flagged ambiguous", () => {
		const [m] = findMoney("tầm 10 củ");
		expect(m).toMatchObject({
			kind: "approx",
			min: 9_000_000,
			max: 11_000_000,
			value: 10_000_000,
			ambiguous: true,
		});
		expect(findMoney("khoảng 12tr")[0]?.kind).toBe("approx");
	});

	it.each([
		["từ 8 đến 10 củ", 8_000_000, 10_000_000],
		["8-10 triệu", 8_000_000, 10_000_000],
		["8tr - 10tr", 8_000_000, 10_000_000],
		["1 tỷ tới 1 tỷ 5", 1_000_000_000, 1_500_000_000],
	])("range %s", (input, min, max) => {
		const all = findMoney(input);
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({ kind: "range", min, max });
	});

	it("finds amounts in a full sentence", () => {
		const all = findMoney(
			"Tìm căn ở Bình Thạnh, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được",
		);
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({ kind: "max", max: 12_000_000 });
	});

	it("ignores a masked phone number and dates", () => {
		expect(findMoney("gọi 090****567 thứ 7 lúc 9h")).toEqual([]);
		expect(findMoney("ngày 19/12")).toEqual([]);
	});
});

describe("formatVnd", () => {
	it("formats in Vietnamese units", () => {
		expect(formatVnd(11_500_000)).toBe("11,5 triệu");
		expect(formatVnd(1_200_000_000)).toBe("1,2 tỷ");
		expect(formatVnd(500_000)).toBe("500 nghìn");
	});
});
