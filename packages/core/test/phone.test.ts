import { describe, expect, it } from "vitest";

import { viewListing } from "../src/listings";
import {
	canSeeFullPhone,
	containsPhone,
	deepContainsPhone,
	deepMaskPhones,
	maskPhone,
	maskPhonesInText,
	normalizePhone,
	type Viewer,
} from "../src/phone";
import type { Listing } from "../src/schema";

describe("maskPhone", () => {
	it("keeps first 3 and last 3 digits", () => {
		expect(maskPhone("0901234567")).toBe("090****567");
	});
	it("normalizes +84 before masking", () => {
		expect(normalizePhone("+84 901 234 567")).toBe("0901234567");
		expect(maskPhone("+84901234567")).toBe("090****567");
	});
});

describe("maskPhonesInText", () => {
	it.each([
		["Liên hệ 0901234567 nhé", "Liên hệ 090****567 nhé"],
		["gọi 0901 234 567", "gọi 090****567"],
		["gọi 0901.234.567", "gọi 090****567"],
		["gọi 090-123-4567", "gọi 090****567"],
		["zalo +84 901 234 567", "zalo 090****567"],
		["zalo +84901234567", "zalo 090****567"],
		["sđt 84901234567", "sđt 090****567"],
		["0912.345.678 hoặc 0987 654 321", "091****678 hoặc 098****321"],
		["máy bàn 028 3812 3456", "máy bàn 028****456"],
		["SĐT:0388123456.", "SĐT:038****456."],
	])("%s", (input, expected) => {
		expect(maskPhonesInText(input)).toBe(expected);
		expect(containsPhone(maskPhonesInText(input))).toBe(false);
	});

	it("does not touch prices, areas or dates", () => {
		const s = "Giá 11.500.000đ, 62m2, 2PN, xem ngày 19/12 lúc 9h, tầng 12";
		expect(maskPhonesInText(s)).toBe(s);
		expect(containsPhone(s)).toBe(false);
	});

	it("detects phones deep inside objects", () => {
		const obj = { a: [{ b: "call 0901 234 567" }] };
		expect(deepContainsPhone(obj)).toBe(true);
		expect(deepContainsPhone(deepMaskPhones(obj))).toBe(false);
	});
});

const listing: Listing = {
	id: "L001",
	title: "Căn 2PN Bình Thạnh - LH 0901.234.567",
	area: "Bình Thạnh",
	address_hint: "Gần chợ Bà Chiểu",
	lat: 10.8012,
	lng: 106.7003,
	price_vnd: 11_500_000,
	price_updated_at: "2026-11-20",
	bedrooms: 2,
	size_m2: 62,
	pet_policy: "cat_ok",
	description: "Nhà đẹp. Gọi +84 912 345 678 hoặc 0987 654 321 để xem.",
	contact: { owner_id: "U045", name: "Anh Minh", phone: "0901234567" },
	viewing_slots: [],
	posted_at: "2026-11-18T08:30:00+07:00",
	status: "active",
};

describe("viewListing by role", () => {
	const masked: Viewer[] = [
		{ role: "guest", id: null },
		{ role: "renter", id: "R001" },
		{ role: "owner", id: "U999" },
		{ role: "system_model", id: null },
		{ role: "system_model", id: "U045" },
	];

	it.each(masked)("$role/$id never sees a full number anywhere", (viewer) => {
		const v = viewListing(listing, viewer);
		expect(v.contact.phone).toBe("090****567");
		expect(deepContainsPhone(v)).toBe(false);
		expect(JSON.stringify(v)).not.toMatch(/0901234567|912 345 678|987 654 321/);
	});

	it("the owner of this listing sees full numbers", () => {
		const v = viewListing(listing, { role: "owner", id: "U045" });
		expect(v.contact.phone).toBe("0901234567");
		expect(v.description).toContain("0987 654 321");
	});

	it("canSeeFullPhone requires owner role and matching id", () => {
		expect(canSeeFullPhone({ role: "owner", id: "U045" }, "U045")).toBe(true);
		expect(canSeeFullPhone({ role: "renter", id: "U045" }, "U045")).toBe(false);
		expect(canSeeFullPhone({ role: "owner", id: null }, "U045")).toBe(false);
	});

	it("does not mutate the stored listing", () => {
		viewListing(listing, { role: "guest", id: null });
		expect(listing.contact.phone).toBe("0901234567");
	});
});
