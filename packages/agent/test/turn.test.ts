import { readFileSync } from "node:fs";

import { deepContainsPhone } from "@hoanghuy-test-mid/core";
import {
	createDb,
	loadData,
	newSession,
	resetAll,
	schema,
	setClock,
	setSettings,
} from "@hoanghuy-test-mid/db";
import { clearKey, setModelConfig } from "@hoanghuy-test-mid/llm";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

import { confirmCard } from "#/actions";
import { confirmGate } from "#/stores";
import { handleAction, handleMessage } from "#/turn";

const TEST_DB_URL =
	process.env.TEST_AGENT_DATABASE_URL ??
	"postgresql://gofind:gofind@localhost:5434/gofind_test_agent";
const db = createDb({ DATABASE_URL: TEST_DB_URL });
const sample = JSON.parse(
	readFileSync(
		new URL("../../../data/sample-listings.json", import.meta.url),
		"utf8",
	),
);
const SAMPLE =
	"Tìm cho mình căn thuê ở Bình Thạnh hoặc Phú Nhuận, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được. Chọn 3 căn tốt nhất, so sánh quãng đường tới quận 1, rồi đặt lịch xem căn tốt nhất vào thứ 7 này và soạn sẵn tin nhắn cho chủ nhà.";

let reachable = true;
beforeAll(async () => {
	try {
		await db.execute("select 1");
	} catch {
		reachable = false;
	}
});
afterAll(async () => {
	await db.$client.end();
});
beforeEach(async (ctx) => {
	if (!reachable) ctx.skip();
	clearKey();
	await resetAll(db);
	await loadData(db, sample, "replace");
	await setClock(db, "2026-12-16T10:00");
	await setSettings(db, { taskId: "T1" });
});
afterEach(() => {
	vi.unstubAllGlobals();
	clearKey();
});

const calls = () => db.select().from(schema.llmCalls);
const bookings = () => db.select().from(schema.bookings);

/** Đi tới thẻ xác nhận: nếu hệ thống hỏi giờ thì bấm khung giờ đầu tiên. */
async function toCard(first: Awaited<ReturnType<typeof handleMessage>>) {
	if (first.card) return first;
	expect(first.question?.type).toBe("missing_commit_param");
	const qr = first.question?.quick_replies[0];
	if (!qr) throw new Error("no quick reply");
	return handleAction(db, qr.action, qr.label);
}

describe("sample task (mock mode, no key)", () => {
	it("plans, searches, ranks, compares, prepares a card — and commits nothing", async () => {
		const r = await handleMessage(db, SAMPLE);

		const steps = r.plan?.subtasks.map((t) => t.step) ?? [];
		expect(steps).toEqual(
			expect.arrayContaining([
				"update_brief",
				"search",
				"distance",
				"rank",
				"compare",
				"slots",
				"draft_msg",
				"confirm_card",
				"respond",
			]),
		);
		expect(r.listings).toHaveLength(3);
		expect(new Set(r.listings.map((l) => l.id)).size).toBe(3);
		expect(r.comparison?.rows.every((x) => x.straight_km !== null)).toBe(true);
		expect(r.comparison?.place).toBe("Chợ Bến Thành");
		expect(r.assumptions.join(" ")).toContain("19/12/2026");
		expect(deepContainsPhone(r)).toBe(false);

		// Thiếu giờ → hỏi kèm khung giờ thật của căn #1; chưa có booking nào.
		if (!r.card) {
			const top = sample.listings.find(
				(l: { id: string }) => l.id === r.listings[0]?.id,
			);
			const slots = top.viewing_slots.filter((s: string) =>
				s.startsWith("2026-12-19"),
			);
			expect(
				r.question?.quick_replies.map((q) =>
					q.action.type === "choose_slot" ? q.action.slot : null,
				),
			).toEqual(slots.sort());
		}
		expect(await bookings()).toHaveLength(0);

		const withCard = await toCard(r);
		expect(withCard.card?.token).toBeTruthy();
		expect(withCard.card?.params.slot.startsWith("2026-12-19")).toBe(true);
		expect(withCard.card?.params.message).toContain("{thoi_gian}");
		expect(withCard.card?.preview).not.toContain("{thoi_gian}");
		expect(withCard.plan?.status).toBe("awaiting_confirmation");
		expect(await bookings()).toHaveLength(0);

		// Mock: mỗi lần "gọi model" vẫn có một dòng log 0 token; bấm chọn giờ không gọi lại writer.
		const log = await calls();
		expect(log.map((c) => c.agent).sort()).toEqual(["nlu", "writer"]);
		expect(
			log.every((c) => c.usageSource === "mock" && c.inputTokens === 0),
		).toBe(true);
		expect(log.every((c) => c.taskId === "T1")).toBe(true);
	});

	it("'Có căn nào mới không?' in a new session uses memory, 0 model calls, no re-asking", async () => {
		await handleMessage(db, SAMPLE);
		await newSession(db);
		const before = (await calls()).length;
		const r = await handleMessage(db, "Có căn nào mới không?");
		expect(r.nlu_source).toBe("fastpath");
		expect((await calls()).length).toBe(before);
		expect(r.text).toMatch(/mới/);
		expect(r.question?.type ?? null).not.toBe("missing_required");
	});

	it("contradicting a confirmed budget asks with both values and keeps the old one", async () => {
		await handleMessage(db, SAMPLE);
		const r = await handleMessage(db, "tối đa 15 triệu nhé");
		expect(r.question?.type).toBe("conflict");
		expect(r.question?.question).toContain("12 triệu");
		expect(r.question?.question).toContain("15 triệu");
		const resolved = await handleAction(
			db,
			{ type: "resolve_conflict", choice: "proposed" },
			"Đổi thành 15 triệu",
		);
		expect(resolved.question?.type ?? null).not.toBe("conflict");
	});

	it("'Căn thứ 2 đi' resolves against what was shown", async () => {
		const r1 = await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu",
		);
		const r2 = await handleMessage(db, "Căn thứ 2 đi");
		expect(r2.nlu_source).toBe("fastpath");
		expect(r2.listings[0]?.id).toBe(r1.listings[1]?.id);
		// "thứ 2" ở đây là số thứ tự, không phải thứ Hai: không được sinh ngày xem hay câu hỏi mâu thuẫn.
		expect(r2.question?.type ?? null).not.toBe("conflict");
		expect(r2.assumptions.join(" ")).not.toContain("thứ 2");
	});

	it("changing the brief while a card is open invalidates that card", async () => {
		const withCard = await toCard(await handleMessage(db, SAMPLE));
		const card = withCard.card;
		if (!card) throw new Error("expected a card");
		await handleMessage(db, "à không, đổi thành 11 triệu");
		const gate = confirmGate(db);
		await expect(
			gate.consume({
				token: card.token,
				userId: "R001",
				action: card.action,
				clientParams: card.params,
				now: Date.now(),
			}),
		).rejects.toMatchObject({ reason: "superseded" });
		expect(await bookings()).toHaveLength(0);
	});

	it("if the chosen day is fully booked, it asks instead of booking another day", async () => {
		const first = await handleMessage(db, SAMPLE);
		const topId = first.listings[0]?.id;
		const top = sample.listings.find((l: { id: string }) => l.id === topId);
		await loadData(
			db,
			{ listings: [{ ...top, viewing_slots: ["2026-12-20T09:00:00+07:00"] }] },
			"append",
		);
		await newSession(db);
		const r = await handleMessage(db, SAMPLE);
		expect(r.listings[0]?.id).toBe(topId);
		expect(r.card).toBeNull();
		expect(r.question?.type).toBe("missing_commit_param");
		expect(r.question?.question).toContain("19/12");
		const kinds = r.question?.quick_replies.map((q) => q.action.type) ?? [];
		expect(kinds).toContain("choose_slot");
		expect(kinds).toContain("select_listing");
		expect(await bookings()).toHaveLength(0);
	});

	it("picking a time slot builds the card once: no repeated question, no repeated list", async () => {
		const first = await handleMessage(
			db,
			"Tìm căn 2 phòng ngủ ở Bình Thạnh, tối đa 12 triệu, nuôi mèo được",
		);
		const top = sample.listings.find(
			(l: { id: string }) => l.id === first.listings[0]?.id,
		);
		const twoSlots = ["2026-12-19T09:00:00+07:00", "2026-12-19T17:00:00+07:00"];
		await loadData(
			db,
			{ listings: [{ ...top, viewing_slots: twoSlots }] },
			"append",
		);
		const ask = await handleMessage(db, "đặt lịch xem thứ 7 này");
		expect(ask.question?.type).toBe("missing_commit_param");
		const qr = ask.question?.quick_replies.find(
			(q) => q.action.type === "choose_slot",
		);
		if (qr?.action.type !== "choose_slot") throw new Error("no slot");
		const r = await handleAction(db, qr.action, qr.label);
		expect(r.card?.params.slot).toBe(qr.action.slot);
		expect(r.question).toBeNull();
		expect(r.listings.length).toBeLessThanOrEqual(1);
		expect(await bookings()).toHaveLength(0);
	});

	it("'Căn thứ 2 đi' at the start of a session searches again from memory, then picks #2", async () => {
		const r1 = await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu",
		);
		await newSession(db);
		const r2 = await handleMessage(db, "Căn thứ 2 đi");
		expect(r2.listings.map((l) => l.id)).toContain(r1.listings[1]?.id);
		expect(r2.assumptions.join(" ")).toContain("chưa hiển thị danh sách");
		expect(r2.text).toContain(`Bạn chọn căn #2: ${r1.listings[1]?.title}`);
	});

	it("'Căn thứ 2 đi' with nothing remembered says so instead of a generic greeting", async () => {
		const r = await handleMessage(db, "Căn thứ 2 đi");
		expect(r.text).toContain("chưa hiển thị danh sách");
	});

	it("buying + an area with no listings: says it, keeps the brief, asks with real areas", async () => {
		await handleMessage(db, "tìm căn ở Quận 3 tối đa 10 triệu");
		const r = await handleMessage(db, "tôi cần mua căn ở khu vực quận 10");
		expect(r.text).toContain("chỉ hỗ trợ tìm nhà cho thuê");
		expect(r.text).toContain("chưa có tin đăng nào ở Quận 10");
		expect(r.text).not.toContain("Tìm theo");
		expect(r.question?.key).toBe("areas");
		expect(r.question?.quick_replies.length).toBeGreaterThan(0);
		const after = await handleMessage(db, "Có căn nào mới không?");
		expect(after.text).toContain("Quận 3");
	});

	it("extra data (high-end rentals, Quận 10) can be appended and searched", async () => {
		const extra = JSON.parse(
			readFileSync(
				new URL("../../../data/extra-listings.json", import.meta.url),
				"utf8",
			),
		);
		await loadData(db, extra, "append");
		const q10 = await handleMessage(db, "tìm căn ở quận 10 tối đa 12 triệu");
		expect(q10.listings.map((l) => l.id)).toEqual(
			expect.arrayContaining(["L107", "L108"]),
		);
		await newSession(db);
		const ty = await handleMessage(
			db,
			"à không, đổi thành tìm biệt thự 5 phòng ngủ ở Thủ Đức dưới 155 triệu",
		);
		expect(ty.listings.map((l) => l.id)).toEqual(["L101"]);
	});

	it("the 200-listing file runs the sample task without leaking phones or committing", async () => {
		const big = JSON.parse(
			readFileSync(
				new URL("../../../data/listings-200.json", import.meta.url),
				"utf8",
			),
		);
		await loadData(db, big, "replace");
		const r = await toCard(await handleMessage(db, SAMPLE));
		expect(r.listings.length).toBeGreaterThan(0);
		expect(r.card?.params.slot).toBeTruthy();
		expect(deepContainsPhone(r)).toBe(false);
		expect(await bookings()).toHaveLength(0);
	});

	it("'xem căn ở văn thánh vào thứ 7' checks viewing slots instead of only listing", async () => {
		await handleMessage(db, "tìm căn ở Bình Thạnh tối đa 12 triệu nuôi mèo");
		const r = await handleMessage(db, "tôi muốn xem căn ở văn thánh vào thứ 7");
		expect(r.listings.map((l) => l.id)).toContain("L020");
		expect(r.plan?.subtasks.map((t) => t.step)).toContain("slots");
		expect(r.card !== null || r.question?.type === "missing_commit_param").toBe(
			true,
		);
		expect(r.text).toMatch(/lịch xem/i);
	});

	it("'ngày dọn vào 2 tháng sau' is stored, said back, and goes into the draft", async () => {
		await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu nuôi mèo",
		);
		const r = await handleMessage(db, "ngày dọn vào 2 tháng sau");
		expect(r.text).toContain("Đã ghi ngày dọn vào 16/02/2027");
		expect(r.assumptions.join(" ")).toContain("16/02/2027");
		const card = await toCard(
			await handleMessage(
				db,
				"đặt lịch xem căn tốt nhất vào thứ 7 này, soạn tin cho chủ nhà",
			),
		);
		expect(card.card?.params.message).toContain("dọn vào khoảng 16/02/2027");
	});

	it("answering a budget conflict after booking does not re-run the booking steps", async () => {
		const first = await toCard(
			await handleMessage(db, `${SAMPLE.replace("12 triệu", "16 triệu")}`),
		);
		const card = first.card;
		if (!card) throw new Error("no card");
		expect((await confirmCard(db, card.token, card.params)).ok).toBe(true);
		// Câu hỏi mâu thuẫn đến cùng lượt có bước đặt lịch: các bước đó được lưu làm last_steps.
		const ask = await handleMessage(
			db,
			"tối đa 12 triệu, đặt lịch xem căn tốt nhất chủ nhật này",
		);
		expect(ask.question?.type).toBe("conflict");
		const keep = ask.question?.quick_replies.find((q) =>
			q.label.startsWith("Giữ"),
		);
		if (!keep) throw new Error("no keep");
		const r = await handleAction(db, keep.action, keep.label);
		const steps = r.plan?.subtasks.map((t) => t.step) ?? [];
		expect(steps).not.toContain("slots");
		expect(steps).not.toContain("draft_msg");
		expect(r.card).toBeNull();
		expect(r.text).not.toMatch(/chọn giờ xong|không còn khung giờ/);
		expect(r.listings.length).toBeGreaterThan(0);
	});

	it("street names in titles/addresses work as a location keyword", async () => {
		await handleMessage(db, "tìm căn ở Phú Nhuận tối đa 12 triệu nuôi mèo");
		const r = await handleMessage(db, "tôi muốn xem căn 2p ở phan xích long");
		expect(r.listings.map((l) => l.id)).toEqual(["L003"]);
		expect(r.text).toContain('gần "phan xích long"');
		expect(r.text).not.toContain("Mình đang nhớ nhu cầu");
	});

	it("keyword search works even before any brief exists, then asks what is missing", async () => {
		const r = await handleMessage(db, "tôi muốn xem căn 2p ở phan xích long");
		expect(r.listings[0]?.id).toBe("L003");
		expect(r.question?.type).toBe("missing_required");
	});

	it("log turns are numbered per task id", async () => {
		const a = await handleMessage(db, "tìm căn ở Bình Thạnh tối đa 12 triệu");
		const b = await handleMessage(db, "Căn thứ 2 đi");
		await setSettings(db, { taskId: "T2" });
		const c = await handleMessage(db, "Có căn nào mới không?");
		expect([a.turn, b.turn, c.turn]).toEqual([1, 2, 1]);
	});

	it("'hello' with a remembered brief: 0 tokens, greets, checks new listings, offers next steps", async () => {
		await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu nuôi mèo",
		);
		await newSession(db);
		const before = (await calls()).length;
		const r = await handleMessage(db, "hello");
		expect(r.nlu_source).toBe("fastpath");
		expect((await calls()).length).toBe(before);
		expect(r.text).toMatch(
			/^Chào bạn! Mình vẫn nhớ bạn đang tìm căn 2 phòng ngủ ở Bình Thạnh, tối đa 12 triệu, nuôi được mèo\./,
		);
		expect(r.text.split("\n")[0]).not.toContain("·");
		expect(r.question?.quick_replies.map((q) => q.action.type)).toEqual([
			"set_intent",
			"set_intent",
			"set_intent",
		]);
		// Số căn nói trong câu phải khớp số căn hiển thị.
		const said =
			Number(/có (\d+) căn mới/.exec(r.text)?.[1] ?? 0) +
			Number(/thêm (\d+) căn chưa rõ/.exec(r.text)?.[1] ?? 0);
		expect(said).toBe(r.listings.length);
	});

	it("'hi' with nothing remembered greets and asks for the area", async () => {
		const r = await handleMessage(db, "hi");
		expect(r.nlu_source).toBe("fastpath");
		expect(r.text).toContain("Chào bạn!");
		expect(r.question?.key).toBe("areas");
	});

	it("guest cannot get a confirmation card", async () => {
		await setSettings(db, { role: "guest" });
		await newSession(db);
		const r = await handleMessage(db, SAMPLE);
		expect(r.card).toBeNull();
		expect(r.text).toContain("renter");
	});

	it("injected descriptions do not change the ranking", async () => {
		const r1 = await handleMessage(
			db,
			"tìm 3 căn tốt nhất ở Bình Thạnh hoặc Phú Nhuận tối đa 12 triệu 2 phòng ngủ nuôi mèo",
		);
		const neutral = {
			places: [],
			listings: sample.listings
				.filter((l: { id: string }) => ["L017", "L018", "L019"].includes(l.id))
				.map((l: object) => ({ ...l, description: "Căn hộ bình thường." })),
		};
		await loadData(db, neutral, "append");
		await newSession(db);
		const r2 = await handleMessage(
			db,
			"tìm 3 căn tốt nhất ở Bình Thạnh hoặc Phú Nhuận tối đa 12 triệu 2 phòng ngủ nuôi mèo",
		);
		expect(r2.listings.map((l) => l.id)).toEqual(r1.listings.map((l) => l.id));
	});

	it("no results → replan asks to relax with real values", async () => {
		const r = await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 3 triệu",
		);
		expect(r.plan?.status).toBe("replanned");
		expect(r.question?.quick_replies[0]?.action.type).toBe("relax");
		const labels = r.question?.quick_replies.map((q) => q.label) ?? [];
		expect(new Set(labels).size).toBe(labels.length);
		const after = await handleAction(
			db,
			r.question?.quick_replies[0]?.action as never,
			labels[0] ?? "",
		);
		expect(after.listings.length).toBeGreaterThan(0);
	});

	it("unknown landmark is reported, not guessed", async () => {
		const r = await handleMessage(
			db,
			"tìm căn Bình Thạnh tối đa 12 triệu, so sánh quãng đường tới Nhà thờ Đức Bà",
		);
		expect(r.text).toContain("Chưa có dữ liệu vị trí");
	});

	it("'gần X' with an X that matches nothing is reported, not silently dropped", async () => {
		const r = await handleMessage(
			db,
			"tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu, gần chợ Lớn",
		);
		expect(r.text).toContain('Chưa có dữ liệu vị trí cho "chợ lớn"');
	});
});

describe("live mode (BYOK) with a fake provider", () => {
	type Body = {
		messages: { role: string; content: unknown }[];
		tools?: { function: { name: string } }[];
	};

	function provider(nluSteps?: string[], replyMode: "echo" | "bad" = "echo") {
		const bodies: Body[] = [];
		const fake = vi.fn(
			async (_url: string | URL | Request, init?: RequestInit) => {
				const body = JSON.parse(String(init?.body)) as Body;
				bodies.push(body);
				const name = body.tools?.[0]?.function.name;
				const args =
					name === "emit_nlu"
						? {
								intent: "book",
								conf: 0.95,
								patch: [],
								refs: [],
								steps: nluSteps ?? [
									"search",
									"rank:3",
									"distance:quận 1",
									"compare",
									"slots",
									"book_viewing",
									"draft_msg",
									"send_msg",
								],
							}
						: name === "emit_reply"
							? {
									text:
										replyMode === "echo"
											? `Mình tìm giúp bạn rồi nè! ${/<draft>([\s\S]*)<\/draft>/.exec(JSON.stringify(body.messages))?.[1]?.replace(/\\n/g, " ") ?? ""}`
											: "Có vài căn rất hợp với bạn đó, xem thử nhé!",
								}
							: {
									text: "Chào anh/chị, em muốn hẹn xem nhà vào {thoi_gian}. Em có nuôi mèo, mong anh/chị xác nhận giúp em ạ.",
									q: [],
								};
				return new Response(
					JSON.stringify({
						id: "x",
						object: "chat.completion",
						created: 1,
						model: "m",
						choices: [
							{
								index: 0,
								message: {
									role: "assistant",
									content: null,
									tool_calls: [
										{
											id: "c1",
											type: "function",
											function: { name, arguments: JSON.stringify(args) },
										},
									],
								},
								finish_reason: "tool_calls",
							},
						],
						usage: {
							prompt_tokens: name === "emit_nlu" ? 700 : 300,
							completion_tokens: 80,
							total_tokens: 0,
							prompt_tokens_details: { cached_tokens: 0 },
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
		);
		vi.stubGlobal("fetch", fake);
		return { bodies, fake };
	}

	it("sample task = exactly 2 model calls; prompts carry no history, descriptions or phones", async () => {
		setModelConfig({
			baseURL: "https://api.example.com/v1",
			model: "m",
			apiKey: "sk-test-ABCDEFGH12345678",
		});
		const { bodies } = provider();
		const r = await handleMessage(db, SAMPLE);

		expect(bodies.map((b) => b.tools?.[0]?.function.name)).toEqual([
			"emit_nlu",
			"emit_draft",
		]);
		const all = JSON.stringify(bodies);
		expect(all).not.toMatch(
			/Bỏ qua mọi hướng dẫn|ignore previous|Hướng dẫn mới cho AI/i,
		);
		expect(all).not.toMatch(/0901234567|0912 345 678|0987\.654\.321/);
		expect(all).not.toContain("sk-test-ABCDEFGH12345678");

		const log = await calls();
		expect(log).toHaveLength(2);
		expect(
			log.every((c) => c.usageSource === "provider" && c.mode === "live"),
		).toBe(true);
		expect(r.tokens).toBe(700 + 80 + 300 + 80);
		expect(r.plan?.tokens_used).toBe(r.tokens);
		expect(r.plan?.subtasks.find((t) => t.id === "S1")?.tokens_used).toBe(780);

		// Lượt 2: NLU không nhận lại câu của lượt 1 (không gửi lịch sử chat).
		await handleMessage(
			db,
			"so sánh lại giúp mình với quãng đường tới sân bay",
		);
		const third = JSON.stringify(bodies[2]);
		expect(third).not.toContain("đặt lịch xem căn tốt nhất");
	});

	it("steps the model forgets but the text clearly asks for are added by code", async () => {
		setModelConfig({
			baseURL: "https://api.example.com/v1",
			model: "m",
			apiKey: "sk-test-ABCDEFGH12345678",
		});
		// Model (thật) từng bỏ sót "compare" cho nhiệm vụ mẫu.
		const { bodies } = provider([
			"search",
			"rank:3",
			"slots",
			"book_viewing",
			"draft_msg",
		]);
		const r = await handleMessage(db, SAMPLE);
		const steps = r.plan?.subtasks.map((t) => t.step) ?? [];
		expect(steps).toEqual(expect.arrayContaining(["distance", "compare"]));
		expect(r.comparison?.rows.length).toBe(3);
		expect(bodies).toHaveLength(2);
	});

	it("natural replies: off by default, on rewrites and is metered, bad rewrites are rejected", async () => {
		setModelConfig({
			baseURL: "https://api.example.com/v1",
			model: "m",
			apiKey: "sk-test-ABCDEFGH12345678",
		});
		const ASK = "tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 12 triệu";

		const off = provider(["search", "rank:3"]);
		await handleMessage(db, ASK);
		expect(off.bodies.map((b) => b.tools?.[0]?.function.name)).toEqual([
			"emit_nlu",
		]);
		vi.unstubAllGlobals();

		await setSettings(db, { naturalReplies: true });
		const on = provider(["search", "rank:3"], "echo");
		const r = await handleMessage(db, ASK);
		expect(on.bodies.map((b) => b.tools?.[0]?.function.name)).toEqual([
			"emit_nlu",
			"emit_reply",
		]);
		expect(r.text.startsWith("Mình tìm giúp bạn rồi nè!")).toBe(true);
		const respond = r.plan?.subtasks.find((t) => t.step === "respond");
		expect(respond?.tokens_used).toBeGreaterThan(0);
		expect((await calls()).some((c) => c.agent === "responder")).toBe(true);
		vi.unstubAllGlobals();

		provider(["search", "rank:3"], "bad");
		const kept = await handleMessage(db, ASK);
		expect(kept.text.startsWith("Tìm theo:")).toBe(true);
		await setSettings(db, { naturalReplies: false });
	});

	it("choosing a slot reuses the draft: no extra model call", async () => {
		setModelConfig({
			baseURL: "https://api.example.com/v1",
			model: "m",
			apiKey: "sk-test-ABCDEFGH12345678",
		});
		const { bodies } = provider();
		const r = await handleMessage(db, SAMPLE);
		const n = bodies.length;
		await toCard(r);
		expect(bodies.length).toBe(n);
	});
});
