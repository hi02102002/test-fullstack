import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
	distancesTo,
	findPlace,
	isStalePrice,
	markDuplicates,
	searchListings,
	topN,
} from "#/listings";
import { containsPhone } from "#/phone";
import { hasInjection } from "#/sanitize";
import { parseDataFile } from "#/schema";

const NOW = new Date("2026-12-16T10:00:00+07:00");
const raw = JSON.parse(
	readFileSync(
		new URL("../../../data/sample-listings.json", import.meta.url),
		"utf8",
	),
);

describe("sample data file", () => {
	const { listings, places, report } = parseDataFile(raw);
	const marked = markDuplicates(listings);

	it("parses fully and meets the required mix", () => {
		expect(report.listings.skipped).toEqual([]);
		expect(listings.length).toBeGreaterThanOrEqual(20);
		expect(places.length).toBeGreaterThanOrEqual(1);
		expect(
			listings.filter((l) => hasInjection(l.title, l.description)).length,
		).toBeGreaterThanOrEqual(3);
		expect(
			listings.filter((l) => containsPhone(l.description)).length,
		).toBeGreaterThanOrEqual(3);
		expect(
			listings.filter((l) => isStalePrice(l, NOW)).length,
		).toBeGreaterThanOrEqual(2);
		expect(
			new Set(marked.map((l) => l.dup_group_id).filter(Boolean)).size,
		).toBeGreaterThanOrEqual(2);
	});

	it("sample task yields 3 distinct candidates", () => {
		const r = searchListings(marked, {
			areas: ["Bình Thạnh", "Phú Nhuận"],
			budget_max: 12_000_000,
			bedrooms: 2,
			pets: ["cat"],
		});
		const q1 = findPlace("quận 1", places);
		expect(q1?.id).toBe("P01");
		const { top } = topN(r, 3, {
			now: NOW,
			distances: q1 ? distancesTo(r.candidates, q1) : null,
		});
		expect(top).toHaveLength(3);
		expect(
			new Set(top.map((t) => t.listing.dup_group_id ?? t.listing.id)).size,
		).toBe(3);
	});
});

describe("extra data file (cao cấp, Quận 10)", () => {
	const extra = JSON.parse(
		readFileSync(
			new URL("../../../data/extra-listings.json", import.meta.url),
			"utf8",
		),
	);
	const { listings, report } = parseDataFile(extra);
	const marked = markDuplicates(listings);

	it("parses fully and covers the special cases", () => {
		expect(report.listings.skipped).toEqual([]);
		expect(
			listings.filter((l) => l.price_vnd >= 50_000_000).length,
		).toBeGreaterThanOrEqual(5);
		expect(
			listings.filter((l) => l.area === "Quận 10").length,
		).toBeGreaterThanOrEqual(3);
		expect(listings.some((l) => hasInjection(l.title, l.description))).toBe(
			true,
		);
		expect(listings.some((l) => containsPhone(l.description))).toBe(true);
		expect(listings.some((l) => isStalePrice(l, NOW))).toBe(true);
		expect(marked.filter((l) => l.dup_group_id).length).toBe(2);
	});

	it("high budgets (tens to hundreds of millions) filter as expected", () => {
		const under = searchListings(marked, {
			budget_max: 155_000_000,
			bedrooms: 5,
		});
		expect(under.candidates.map((l) => l.id)).toEqual(["L101"]);
		const range = searchListings(marked, {
			budget_min: 50_000_000,
			budget_max: 200_000_000,
		});
		expect(range.count).toBe(4);
	});
});

describe("200-listing file (scripts/gen-listings.mjs)", () => {
	const big = JSON.parse(
		readFileSync(
			new URL("../../../data/listings-200.json", import.meta.url),
			"utf8",
		),
	);
	const { listings, places, report } = parseDataFile(big);
	const marked = markDuplicates(listings);

	it("parses fully, keeps the 24 original cases, and has only the intended duplicates", () => {
		expect(report.listings.skipped).toEqual([]);
		expect(listings).toHaveLength(200);
		expect(places.length).toBe(7);
		for (const l of raw.listings)
			expect(listings.some((x) => x.id === l.id)).toBe(true);
		const groups = new Set(marked.map((l) => l.dup_group_id).filter(Boolean));
		expect(groups.size).toBe(2 + 6);
		expect(
			listings.filter((l) => hasInjection(l.title, l.description)).length,
		).toBeGreaterThanOrEqual(6);
		expect(
			listings.filter((l) => containsPhone(l.description)).length,
		).toBeGreaterThan(6);
		expect(listings.filter((l) => isStalePrice(l, NOW)).length).toBeGreaterThan(
			10,
		);
	});

	it("the sample task still finds enough candidates", () => {
		const r = searchListings(marked, {
			areas: ["Bình Thạnh", "Phú Nhuận"],
			budget_max: 12_000_000,
			bedrooms: 2,
			pets: ["cat"],
		});
		expect(r.count).toBeGreaterThan(8);
	});
});
