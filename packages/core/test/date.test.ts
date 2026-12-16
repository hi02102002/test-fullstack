import { describe, expect, it } from "vitest";

import { parseDateTime } from "#/date";
import { dowOf, vnDate } from "#/time";

// Thứ 4, 16/12/2026 10:00 giờ VN
const WED = new Date("2026-12-16T10:00:00+07:00");

const d = (text: string, now = WED) => parseDateTime(text, now);

describe("time helpers", () => {
	it("uses Vietnam calendar day, not UTC", () => {
		// 23:30 UTC ngày 18 = 06:30 sáng thứ 7 ngày 19 ở VN
		expect(vnDate(new Date("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
		expect(dowOf("2026-12-19")).toBe(6);
	});
});

describe("parseDateTime: weekdays", () => {
	it.each([
		["thứ 7 này", "2026-12-19"],
		["thứ bảy này", "2026-12-19"],
		["t7", "2026-12-19"],
		["thứ 7", "2026-12-19"],
		["chủ nhật", "2026-12-20"],
		["CN tuần này", "2026-12-20"],
		["thứ 4 này", "2026-12-16"],
		["thứ 2 này", "2026-12-21"],
		["thứ 7 tuần sau", "2026-12-26"],
		["thứ bảy tuần tới", "2026-12-26"],
		["thứ 2 tuần sau", "2026-12-21"],
		["thứ 6", "2026-12-18"],
	])("%s → %s", (text, date) => {
		expect(d(text)?.date).toBe(date);
	});

	it("states the interpretation as a rule", () => {
		expect(d("thứ 7 này")?.rule).toContain("19/12/2026");
	});

	it("'thứ 7 này' on Saturday morning is today", () => {
		expect(d("thứ 7 này", new Date("2026-12-19T09:00:00+07:00"))?.date).toBe(
			"2026-12-19",
		);
	});

	it("'thứ 7 này' on Saturday after 18h jumps to next Saturday", () => {
		expect(d("thứ 7 này", new Date("2026-12-19T19:00:00+07:00"))?.date).toBe(
			"2026-12-26",
		);
	});

	it("'tuần sau' on Sunday uses the next ISO week", () => {
		const sun = new Date("2026-12-20T10:00:00+07:00");
		expect(d("thứ 7 tuần sau", sun)?.date).toBe("2026-12-26");
		expect(d("thứ 2 tuần sau", sun)?.date).toBe("2026-12-21");
	});
});

describe("parseDateTime: relative and absolute", () => {
	it.each([
		["hôm nay", "2026-12-16"],
		["mai", "2026-12-17"],
		["ngày mai", "2026-12-17"],
		["mốt", "2026-12-18"],
		["ngày kia", "2026-12-18"],
		["cuối tuần", "2026-12-19"],
		["cuối tuần sau", "2026-12-26"],
		["25/12", "2026-12-25"],
		["5/1", "2027-01-05"],
		["3/2/2027", "2027-02-03"],
	])("%s → %s", (text, date) => {
		expect(d(text)?.date).toBe(date);
	});

	it("ordinals like 'căn thứ 2' are not weekdays", () => {
		expect(d("Căn thứ 2 đi")).toBeNull();
		expect(d("lấy tin thứ ba")).toBeNull();
		expect(d("xem căn thứ 2 vào thứ 7 này")?.date).toBe("2026-12-19");
		expect(d("thứ 2 tuần sau")?.date).toBe("2026-12-21");
		expect(d("nhà thứ 2 đẹp hơn")).toBeNull();
	});

	it("'xem nhà thứ 7' and a weekday with 'này/tuần sau' are dates", () => {
		expect(d("xem nhà thứ 7 tuần sau")?.date).toBe("2026-12-26");
		expect(d("tìm căn 2pn, xem nhà thứ 7")?.date).toBe("2026-12-19");
		expect(d("căn thứ 7 tuần sau")?.date).toBe("2026-12-26");
	});

	it("does not read 'này' as 'nay'", () => {
		expect(d("căn này")).toBeNull();
	});
});

describe("parseDateTime: times", () => {
	it.each([
		["9h sáng thứ 7", "2026-12-19", "09:00"],
		["3 giờ chiều mai", "2026-12-17", "15:00"],
		["15h30 thứ 6", "2026-12-18", "15:30"],
		["9:30 thứ 7", "2026-12-19", "09:30"],
		["7h tối nay", "2026-12-16", "19:00"],
		["9 giờ rưỡi", null, "09:30"],
	])("%s", (text, date, time) => {
		const r = d(text);
		expect(r?.date ?? null).toBe(date);
		expect(r?.time).toBe(time);
	});

	it("keeps day part when no exact time is given", () => {
		const r = d("chiều thứ 6");
		expect(r).toMatchObject({
			date: "2026-12-18",
			time: null,
			part: "afternoon",
		});
	});

	it("'tối đa' / 'tối thiểu' are about money, not the evening", () => {
		expect(d("tối đa 12 triệu")).toBeNull();
		expect(d("tối thiểu 50m2, xem thứ 7 này")?.part ?? null).toBeNull();
		expect(d("tối đa 12 triệu, xem tối thứ 7")?.part).toBe("evening");
	});

	it("does not read prices or bedroom counts as times", () => {
		expect(d("12 triệu 2 phòng ngủ")).toBeNull();
	});
});

describe("parseDateTime: days, weeks, months from now", () => {
	it.each([
		["ngày dọn vào 2 tháng sau", "2027-02-16"],
		["1 tháng nữa", "2027-01-16"],
		["3 ngày nữa", "2026-12-19"],
		["2 tuần nữa", "2026-12-30"],
		["nửa tháng nữa", "2026-12-31"],
		["tuần sau", "2026-12-21"],
		["tháng sau", "2027-01-01"],
		["đầu tháng sau", "2027-01-01"],
		["giữa tháng sau", "2027-01-15"],
		["cuối tháng này", "2026-12-31"],
		["cuối tháng sau", "2027-01-31"],
		["giữa tháng 1", "2027-01-15"],
		["đầu tháng 3", "2027-03-01"],
	])("%s → %s", (text, date) => {
		expect(d(text)?.date).toBe(date);
		expect(d(text)?.rule).toContain(date.split("-").reverse().join("/"));
	});

	it("'tháng 2 phòng ngủ' or '2 tháng' alone are not dates", () => {
		expect(d("thuê 2 tháng")?.date ?? null).toBeNull();
		expect(d("căn 2 phòng ngủ")?.date ?? null).toBeNull();
	});
});
