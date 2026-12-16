import { describe, expect, it } from "vitest";

import { choiceLabels, shortText } from "#/listings";

const T = "Căn hộ 2PN Phú Nhuận gần công viên Gia Định";

describe("choiceLabels: buttons for listings stay distinguishable", () => {
	it("same title, different price → title + price", () => {
		const [a, b] = choiceLabels([
			{ id: "L329", title: T, price_vnd: 8_200_000, size_m2: 62 },
			{ id: "L257", title: T, price_vnd: 9_500_000, size_m2: 53 },
		]);
		expect(a).toContain("8,2 triệu");
		expect(b).toContain("9,5 triệu");
		expect(a).not.toBe(b);
	});

	it("same title and price → adds size, then id", () => {
		const bySize = choiceLabels([
			{ id: "A", title: T, price_vnd: 9e6, size_m2: 50 },
			{ id: "B", title: T, price_vnd: 9e6, size_m2: 60 },
		]);
		expect(bySize[0]).toContain("50m²");
		expect(new Set(bySize).size).toBe(2);
		const byId = choiceLabels([
			{ id: "A", title: T, price_vnd: 9e6, size_m2: 50 },
			{ id: "B", title: T, price_vnd: 9e6, size_m2: 50 },
		]);
		expect(byId[0]).toContain("A");
		expect(byId[1]).toContain("B");
	});

	it("long titles are cut at a word boundary", () => {
		expect(shortText(T, 40)).toBe("Căn hộ 2PN Phú Nhuận gần công viên Gia…");
		expect(shortText("ngắn", 40)).toBe("ngắn");
	});
});
