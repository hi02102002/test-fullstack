import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
	distancesTo,
	findPlace,
	isStalePrice,
	markDuplicates,
	searchListings,
	topN,
} from "../src/listings";
import { containsPhone } from "../src/phone";
import { hasInjection } from "../src/sanitize";
import { parseDataFile } from "../src/schema";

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
