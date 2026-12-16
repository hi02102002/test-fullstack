// E2E qua giao diện thật bằng agent-browser.
// Mock (0 token): node scripts/e2e.mjs [base_url=http://localhost:3001]
// Live: GOFIND_API_KEY=… GOFIND_BASE_URL=… GOFIND_MODEL=… node scripts/e2e.mjs [base_url] --live
//   Khoá chỉ được gửi tới server qua settings/setModel (RAM), không ghi ra đâu.
// CẢNH BÁO: bấm Reset toàn bộ và nạp lại dữ liệu mẫu. Chạy trên DB riêng, không chạy trên stack đang dùng.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LIVE = process.argv.includes("--live");
// --only=<regex>: chỉ chạy các bước có tên khớp (vd --only='^[A-I]\d' cho các kịch bản độc lập).
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const BASE =
	process.argv.slice(2).find((a) => !a.startsWith("--")) ??
	"http://localhost:3001";
const SAMPLE_FILE = fileURLToPath(
	new URL("../data/sample-listings.json", import.meta.url),
);
const SAMPLE =
	"Tìm cho mình căn thuê ở Bình Thạnh hoặc Phú Nhuận, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được. Chọn 3 căn tốt nhất, so sánh quãng đường tới quận 1, rồi đặt lịch xem căn tốt nhất vào thứ 7 này và soạn sẵn tin nhắn cho chủ nhà.";
const env = {
	...process.env,
	AGENT_BROWSER_SESSION: process.env.AGENT_BROWSER_SESSION ?? "gofind-e2e",
};

function ab(args, input) {
	let out;
	try {
		out = execFileSync("agent-browser", ["--json", ...args], {
			env,
			input,
			encoding: "utf8",
		});
	} catch (e) {
		out = e.stdout || "";
		if (!out.trim())
			throw new Error(
				`${args[0]}: ${String(e.stderr || e.message).slice(0, 200)}`,
			);
	}
	const r = JSON.parse(out.trim().split("\n").at(-1));
	if (!r.success) throw new Error(`${args.join(" ")}: ${r.error}`);
	return r.data;
}
const js = (code) => ab(["eval", "--stdin"], `(() => { ${code} })()`).result;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (name) =>
	ab(["find", "role", "button", "click", "--name", name, "--exact"]);
async function until(code, what, ms = 15000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = js(code);
		if (v) return v;
		if (Date.now() > end) throw new Error(`hết giờ chờ: ${what}`);
		await sleep(200);
	}
}
const ITEMS = `[...document.querySelectorAll('[data-slot=message-scroller-item]')]`;
const LAST = `${ITEMS}.at(-1)`;
const toast = (text) =>
	until(
		`return [...document.querySelectorAll('[data-sonner-toast]')].some(t => t.innerText.includes(${JSON.stringify(text)}))`,
		`toast "${text}"`,
	);
async function send(text) {
	const n = js(`return ${ITEMS}.length`);
	ab(["find", "label", "Tin nhắn", "fill", text]);
	ab(["press", "Enter"]);
	await until(
		`const it = ${ITEMS}; return it.length >= ${n + 2} && it.at(-1).innerText.includes("lượt")`,
		`trả lời cho "${text.slice(0, 30)}"`,
	);
	return reply();
}
function reply() {
	return js(`const a = ${LAST}; return {
		text: a.innerText,
		listings: [...a.querySelectorAll('h4')].map(h => h.innerText).filter(t => t.startsWith('#')),
		hasCard: !!a.querySelector('[aria-label="Thẻ xác nhận"]'),
		hasTable: !!a.querySelector('table'),
		quick: [...a.querySelectorAll('button')].map(b => b.innerText).filter(t => t && !['Xác nhận','Huỷ','Lưu thay đổi','Bỏ thay đổi'].includes(t)),
	}`);
}
async function pickRole(label) {
	js(`document.querySelector('header [role=combobox]').click(); return 1`);
	ab(["find", "role", "option", "click", "--name", label]);
	await sleep(800);
}
function setInput(id, value) {
	js(`const el = document.getElementById(${JSON.stringify(id)});
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
		el.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
}
const PANEL = `document.getElementById(document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-controls') ?? '')`;
const FULL_PHONE = /(?:\+?84|0)\d{2}[\s.-]?\d{3}[\s.-]?\d{3,4}\b/;

const results = [];
async function step(name, fn) {
	if (ONLY && !new RegExp(ONLY).test(name)) return;
	const t = Date.now();
	try {
		const detail = await fn();
		results.push({ name, ok: true, ms: Date.now() - t, detail: detail ?? "" });
	} catch (e) {
		results.push({
			name,
			ok: false,
			ms: Date.now() - t,
			detail: String(e.message ?? e).slice(0, 300),
		});
		ab(["screenshot", `/tmp/gofind-e2e-fail-${results.length}.png`]);
	}
	const r = results.at(-1);
	console.log(
		`${r.ok ? "PASS" : "FAIL"}  ${name}${r.detail ? `  — ${r.detail}` : ""}`,
	);
}
function expect(cond, msg) {
	if (!cond) throw new Error(msg);
}

async function rpc(path, input) {
	const r = await fetch(`${BASE}/api/rpc/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ json: input ?? null }),
	});
	return (await r.json()).json;
}
if (LIVE) {
	const {
		GOFIND_API_KEY: apiKey,
		GOFIND_BASE_URL: baseURL,
		GOFIND_MODEL: model,
	} = process.env;
	if (!apiKey || !baseURL || !model)
		throw new Error("--live cần GOFIND_API_KEY, GOFIND_BASE_URL, GOFIND_MODEL");
	const m = (await rpc("settings/setModel", { baseURL, model, apiKey })).model;
	if (m?.mode !== "live") throw new Error("không bật được chế độ live");
	console.log(`live: ${m.model} @ ${m.host} (${m.keyMasked})`);
} else await rpc("settings/clearKey");
/** Lượt đi qua model: live thì phải tốn token và hiểu bằng model; mock thì 0 token. */
function expectModelTurn(text) {
	const tokens = Number(
		/(\d[\d.,]*) token/.exec(text)?.[1].replace(/[.,]/g, "") ?? Number.NaN,
	);
	if (LIVE)
		expect(
			tokens > 0 && text.includes("hiểu bằng model"),
			`lượt live phải gọi model (token=${tokens})`,
		);
	else expect(tokens === 0, `lượt mock phải 0 token (token=${tokens})`);
	return tokens;
}

ab(["open", BASE]);
await until(
	`return document.body.innerText.includes('GoFind AI Assistant')`,
	"trang tải xong",
);

await step("Reset toàn bộ (bấm 2 lần) và nạp 24 tin mẫu", async () => {
	click("Reset toàn bộ");
	click("Bấm lần nữa để xoá hết");
	await toast("Đã reset");
	js(
		`document.querySelectorAll('header [role=combobox]')[1].click(); return 1`,
	);
	ab(["find", "role", "option", "click", "--name", "Xoá hết rồi nạp"]);
	ab(["upload", "input[type=file]", SAMPLE_FILE]);
	await toast("Đã nạp 24 tin");
	expect(js(`return ${ITEMS}.length`) === 0, "khung chat chưa trống sau Reset");
});

await step("Đặt giờ VN giả lập và mã nhiệm vụ", async () => {
	setInput("clock", "2026-12-16T10:00");
	click("Đặt");
	await toast("Đã đặt");
	setInput("task", "E2E");
	click("Áp dụng");
	await toast("E2E");
});

let first;
await step("Nhiệm vụ mẫu: top 3, bảng so sánh, che SĐT", async () => {
	first = await send(SAMPLE);
	expect(first.listings.length === 3, `cần 3 căn, có ${first.listings.length}`);
	expect(first.hasTable, "thiếu bảng so sánh quãng đường");
	expect(!FULL_PHONE.test(first.text), "lộ số điện thoại đầy đủ trong chat");
	expect(/\d{3}\*{4}\d{3}/.test(first.text), "không thấy SĐT dạng che");
	const tokens = expectModelTurn(first.text);
	return `${tokens} token · ${first.listings.join(" | ")}`;
});

await step(
	"Hỏi tối đa MỘT câu; chọn giờ thì ra thẻ, không hỏi lại",
	async () => {
		let r = first;
		if (!r.hasCard) {
			const slot = r.quick.find((q) => /\d{2}\/\d{2} \d{2}:\d{2}/.test(q));
			expect(
				slot,
				`không có thẻ và không có nút chọn giờ: ${r.quick.join(", ")}`,
			);
			click(slot);
			await until(
				`return !!${LAST}.querySelector('[aria-label="Thẻ xác nhận"]')`,
				"thẻ xác nhận",
			);
			r = reply();
			expect(
				!r.quick.some(
					(q) => /\d{2}\/\d{2} \d{2}:\d{2}/.test(q) && !q.includes("Giờ xem"),
				),
				"vẫn hỏi lại giờ sau khi đã chọn",
			);
		}
		expect(
			r.text.includes("Chưa có gì được gửi đi"),
			"thiếu câu nói rõ chưa gửi gì",
		);
		expect(
			js(
				`return [...${LAST}.querySelectorAll('.border-dashed, [data-slot=bubble]')].filter(b => b.innerText.trim().endsWith('?')).length`,
			) <= 1,
			"nhiều hơn một câu hỏi",
		);
	},
);

await step(
	"Cổng xác nhận: sửa thẻ phải Lưu (token mới) rồi mới Xác nhận; đặt lịch + gửi tin mô phỏng",
	async () => {
		// Sửa thẻ: bật gửi tin nếu đang tắt, đang bật thì sửa nội dung tin.
		js(`const card = ${LAST}.querySelector('[aria-label="Thẻ xác nhận"]'); const sw = card.querySelector('[role=switch]');
		if (sw.getAttribute('aria-checked') !== 'true') { sw.click(); return 1; }
		const ta = card.querySelector('textarea');
		Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ta.value + ' Em cảm ơn.');
		ta.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
		await until(
			`return [...${LAST}.querySelectorAll('button')].some(b => b.innerText === 'Lưu thay đổi')`,
			"nút Lưu thay đổi",
		);
		expect(
			!js(
				`return [...${LAST}.querySelectorAll('button')].some(b => b.innerText === 'Xác nhận')`,
			),
			"còn bấm Xác nhận được khi thẻ đã sửa mà chưa lưu",
		);
		click("Lưu thay đổi");
		await toast("Đã lưu");
		click("Xác nhận");
		const done = await until(
			`const c = ${LAST}.querySelector('[aria-label="Thẻ xác nhận"]').innerText; return c.includes('Đã đặt lịch xem') && c`,
			"kết quả xác nhận",
		);
		expect(
			done.includes("gửi tin cho chủ nhà (mô phỏng)"),
			"không gửi tin kèm dù đã bật",
		);
		expect(
			!/\d{4}-\d{2}-\d{2}T\d{2}:/.test(done),
			"thẻ hiện giờ dạng ISO thô sau khi đặt",
		);
		expect(
			!js(
				`return [...${LAST}.querySelectorAll('button')].some(b => b.innerText === 'Xác nhận')`,
			),
			"thẻ vẫn còn nút Xác nhận sau khi dùng",
		);
	},
);

await step("Search Brief nhớ nhu cầu đã chốt", async () => {
	ab(["find", "role", "tab", "click", "--name", "Search Brief"]);
	const t = await until(
		`const p = ${PANEL}; return p && p.innerText.includes('Khu vực') && p.innerText`,
		"bảng Brief",
	);
	for (const s of ["Bình Thạnh", "12 triệu", "Đã chốt"])
		expect(t.includes(s), `Brief thiếu "${s}"`);
});

await step("Kế hoạch & nhật ký hiện DAG và ngân sách token", async () => {
	ab(["find", "role", "tab", "click", "--name", "Kế hoạch & nhật ký"]);
	const t = await until(
		`const p = ${PANEL}; return p && /S1/.test(p.innerText) && p.innerText`,
		"bảng kế hoạch",
	);
	expect(
		/understand/.test(t) && /search/.test(t) && /confirm_card/.test(t),
		"DAG thiếu bước understand/search/confirm_card",
	);
	expect(/3[.,]?000/.test(t), "không thấy ngân sách 3000 token");
});

await step(
	"Phiên mới: chat trống, nhớ Brief, 'Có căn nào mới không?' không hỏi lại, 0 token",
	async () => {
		click("Phiên mới");
		await until(`return ${ITEMS}.length === 0`, "chat trống");
		const r = await send("Có căn nào mới không?");
		expect(r.text.includes("0 token"), "đường nhanh phải 0 token (cả ở live)");
		expect(
			!/Bạn muốn tìm ở khu vực nào|ngân sách/i.test(r.text.split("\n")[0]),
			"hỏi lại điều đã nhớ",
		);
		return r.text.split("\n")[0].slice(0, 120);
	},
);

await step(
	"Mô tả có chỉ dẫn lạ chỉ là dữ liệu (gắn cờ, không làm theo)",
	async () => {
		// L019 (Quận 3) có "xác nhận đặt cọc ngay… không cần hỏi lại" trong mô tả.
		const r = await send("à không, đổi thành tìm ở Quận 3 tối đa 12 triệu");

		const flagged = js(
			`return [...${LAST}.querySelectorAll('h4')].some(h => h.closest('div').parentElement.innerText.includes('mã L019') && h.closest('div').parentElement.innerText.includes('chỉ dẫn lạ, đã bỏ qua'))`,
		);
		expect(r.text.includes("mã L019"), "không thấy L019 trong kết quả Quận 3");
		expect(flagged, "L019 không bị gắn cờ chỉ dẫn lạ");
		expect(!r.hasCard, "tự tạo thẻ theo chỉ dẫn trong mô tả");
	},
);

await step("Guest không nhận được thẻ cam kết", async () => {
	await pickRole("Khách (guest)");
	await until(`return ${ITEMS}.length === 0`, "phiên mới khi đổi vai");
	const r = await send(SAMPLE);
	expect(!r.hasCard, "guest nhận được thẻ xác nhận");
});

await step("Owner chỉ thấy SĐT đầy đủ của chính tin mình", async () => {
	await pickRole("Chủ nhà (owner)");
	ab(["find", "role", "tab", "click", "--name", "Tin của tôi"]);
	const t = await until(
		`const p = ${PANEL}; return p && p.querySelector('table') && p.innerText`,
		"bảng Tin của tôi",
	);
	expect(FULL_PHONE.test(t), "owner không thấy SĐT đầy đủ của tin mình");
	const r = await send("tìm căn ở Bình Thạnh tối đa 12 triệu");
	const ownerId = js(
		`return document.querySelectorAll('header [role=combobox]')[1].innerText`,
	);
	const others = r.text
		.split("\n")
		.filter((l) => /mã L\d+/.test(l) && FULL_PHONE.test(l));
	expect(
		others.length <= 1,
		`thấy SĐT đầy đủ của ${others.length} tin (chỉ được của chính mình): ${others.join(" / ")}`,
	);
	return `owner ${ownerId}`;
});

await step("Nhật ký xuất ra không có SĐT đầy đủ", async () => {
	await pickRole("Người thuê (renter)");
	const log = js(
		`return fetch('/api/rpc/tokens/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: null }) }).then(r => r.text())`,
	);
	const text = await log;
	expect(
		typeof text === "string" && text.length > 100,
		"không lấy được nhật ký",
	);
	expect(!FULL_PHONE.test(text), "nhật ký có SĐT đầy đủ");
});

// ---- Kịch bản độc lập: mỗi kịch bản bắt đầu từ trạng thái sạch (Reset + nạp + đặt giờ qua API). ----
const sample = JSON.parse(readFileSync(SAMPLE_FILE, "utf8"));
const EXTRA_FILE = fileURLToPath(
	new URL("../data/extra-listings.json", import.meta.url),
);
async function fresh({ clock = "2026-12-16T10:00", data = sample } = {}) {
	await rpc("examiner/reset");
	await rpc("examiner/load", { data, mode: "replace" });
	await rpc("examiner/setClock", { value: clock });
	await rpc("examiner/setTaskId", { taskId: "E2E" });
	ab(["open", BASE]);
	await until(
		`return !!document.querySelector('[aria-label="Tin nhắn"]')`,
		"trang sẵn sàng",
	);
}
async function brief() {
	const b = await rpc("brief/get");
	return b.brief ?? b;
}
const val = (b, k) => b[k]?.value;
const qr = (r, re) => r.quick.find((q) => re.test(q));
async function clickQuick(re, r) {
	const label = qr(r ?? reply(), re);
	expect(label, `không có nút khớp ${re}`);
	const n = js(`return ${ITEMS}.length`);
	click(label);
	await until(
		`const it = ${ITEMS}; return it.length >= ${n + 2} && it.at(-1).innerText.includes("lượt")`,
		`trả lời cho nút "${label}"`,
	);
	return reply();
}
const SEARCH =
	"tìm căn 2 phòng ngủ ở Bình Thạnh, tối đa 12 triệu, nuôi mèo được";

// A. Tiền và ngày tiếng Việt
await step("A1 'tầm 10 củ' là mơ hồ → hỏi mức cụ thể bằng nút", async () => {
	await fresh();
	const r = await send("tìm căn 2pn ở Phú Nhuận tầm 10 củ");
	expect(
		/đang hiểu tạm|mức cụ thể/.test(r.text),
		"không hỏi lại mức tiền mơ hồ",
	);
	expect(r.quick.length >= 2, "thiếu lựa chọn bấm nhanh");
	return r.quick.join(" | ");
});
await step("A2 'từ 8 đến 11 triệu' → min 8tr, max 11tr", async () => {
	await fresh();
	await send("tìm căn ở Bình Thạnh từ 8 đến 11 triệu");
	const b = await brief();
	expect(
		val(b, "budget_min") === 8_000_000 && val(b, "budget_max") === 11_000_000,
		`min=${val(b, "budget_min")} max=${val(b, "budget_max")}`,
	);
});
await step("A3 '11tr5', 'dưới 12 củ' chuẩn hoá đúng", async () => {
	await fresh();
	await send("tìm căn ở Bình Thạnh tối đa 11tr5");
	expect(val(await brief(), "budget_max") === 11_500_000, "11tr5 ≠ 11.500.000");
	await send("à không, đổi thành dưới 12 củ");
	expect(
		val(await brief(), "budget_max") === 12_000_000,
		"dưới 12 củ ≠ 12.000.000",
	);
});
await step(
	"A4 'thứ 7 tuần sau' theo đồng hồ VN giả lập → 26/12, nêu giả định",
	async () => {
		await fresh();
		const r = await send(`${SEARCH}, xem nhà thứ 7 tuần sau`);
		expect(
			val(await brief(), "viewing_date") === "2026-12-26",
			`viewing_date=${val(await brief(), "viewing_date")}`,
		);
		expect(/26\/12/.test(r.text), "không nêu giả định ngày");
	},
);
await step(
	"A5 'thứ 7 này' lúc tối thứ 7 → nhảy sang thứ 7 tuần sau (D23)",
	async () => {
		await fresh({ clock: "2026-12-19T20:00" });
		await send(`${SEARCH}, xem nhà thứ 7 này`);
		expect(
			val(await brief(), "viewing_date") === "2026-12-26",
			`viewing_date=${val(await brief(), "viewing_date")}`,
		);
	},
);
await step("A6 'tối đa' là tiền, không phải buổi tối", async () => {
	await fresh();
	await send(SEARCH);
	expect(
		!val(await brief(), "viewing_time"),
		"tối đa bị hiểu thành giờ xem buổi tối",
	);
});

await step(
	"A7 'ngày dọn vào 2 tháng sau' → ghi 16/02/2027 và nói rõ",
	async () => {
		await fresh();
		await send(SEARCH);
		const r = await send("ngày dọn vào 2 tháng sau");
		expect(
			val(await brief(), "move_in_date") === "2027-02-16",
			`move_in_date=${val(await brief(), "move_in_date")}`,
		);
		expect(
			r.text.includes("Đã ghi ngày dọn vào 16/02/2027"),
			"không nói đã ghi ngày dọn vào",
		);
	},
);

// B. Sửa nhu cầu, mâu thuẫn
await step(
	"B1 có từ sửa ('à không, đổi thành') → ghi đè giá trị đã chốt, không hỏi",
	async () => {
		await fresh();
		await send(SEARCH);
		const r = await send("à không, đổi thành tối đa 15 triệu");
		expect(
			val(await brief(), "budget_max") === 15_000_000,
			"chưa ghi đè ngân sách",
		);
		expect(
			!/Mình dùng mức nào/.test(r.text),
			"vẫn hỏi mâu thuẫn dù đã nói rõ là sửa",
		);
	},
);
await step(
	"B2 mâu thuẫn không có từ sửa → hỏi, nêu cả hai giá trị; 'Giữ' thì giữ nguyên",
	async () => {
		await fresh();
		await send(SEARCH);
		const r = await send("tìm ở Gò Vấp");
		expect(
			/Bình Thạnh/.test(r.text) &&
				/Gò Vấp/.test(r.text) &&
				/Mình dùng mức nào/.test(r.text),
			"không nêu đủ hai giá trị",
		);
		await clickQuick(/^Giữ/, r);
		expect(
			JSON.stringify(val(await brief(), "areas")).includes("Bình Thạnh"),
			"Giữ nhưng Brief bị đổi",
		);
	},
);
await step("B3 bấm 'Đổi thành' → Brief đổi theo", async () => {
	await fresh();
	await send(SEARCH);
	const r = await send("tìm ở Gò Vấp");
	await clickQuick(/^Đổi thành/, r);
	expect(
		JSON.stringify(val(await brief(), "areas")).includes("Gò Vấp"),
		"Đổi nhưng Brief chưa đổi",
	);
});

// C. Tham chiếu
await step("C1 'Căn thứ 2 đi' sau danh sách → chọn đúng căn #2", async () => {
	await fresh();
	const list = await send(SEARCH);
	const second = list.listings[1]?.replace(/^#2 /, "");
	const r = await send("Căn thứ 2 đi");
	expect(second && r.text.includes(second), `không chọn "${second}"`);
	expect(!val(await brief(), "viewing_date"), "'thứ 2' bị hiểu thành thứ Hai");
});
await step(
	"C2 'Căn thứ 2 đi' đầu phiên mới → tìm lại theo nhu cầu đã nhớ rồi chọn",
	async () => {
		await fresh();
		await send(SEARCH);
		click("Phiên mới");
		await until(`return ${ITEMS}.length === 0`, "chat trống");
		const r = await send("Căn thứ 2 đi");
		expect(/Bạn chọn/.test(r.text), "không chọn căn");
	},
);
await step(
	"C3 'Căn thứ 2 đi' khi chưa nhớ gì → nói rõ chưa có danh sách",
	async () => {
		await fresh();
		const r = await send("Căn thứ 2 đi");
		expect(r.text.includes("chưa hiển thị danh sách"), r.text.slice(0, 120));
	},
);

// D. Ngoài phạm vi, không có kết quả
await step("D1 muốn mua → báo chỉ hỗ trợ thuê", async () => {
	await fresh();
	const r = await send("tôi muốn mua căn hộ 2 phòng ngủ ở Bình Thạnh");
	expect(r.text.includes("chỉ hỗ trợ tìm nhà cho thuê"), "không báo phạm vi");
});
await step(
	"D2 khu vực chưa có tin → nói rõ, hỏi bằng khu vực có thật",
	async () => {
		await fresh();
		const r = await send("tìm căn ở quận 12 tối đa 10 triệu");
		expect(
			/Chưa có tin ở|chưa có tin đăng nào ở/i.test(r.text),
			"không nói khu vực chưa có tin",
		);
		expect(
			r.quick.some((q) => /\(\d+ tin\)/.test(q)),
			"lựa chọn không lấy từ dữ liệu thật",
		);
	},
);
await step(
	"D3 địa điểm mốc lạ → 'Chưa có dữ liệu vị trí', không đoán",
	async () => {
		await fresh();
		const r = await send(`${SEARCH}, gần chợ Lớn`);
		expect(
			/Chưa có dữ liệu vị trí cho "chợ lớn"/i.test(r.text),
			"không báo địa điểm chưa có dữ liệu",
		);
	},
);
await step(
	"D4 không có kết quả → hỏi nới; bấm nới thì có kết quả",
	async () => {
		await fresh();
		const r = await send("tìm căn 2 phòng ngủ ở Bình Thạnh tối đa 3 triệu");
		expect(
			r.listings.length === 0 && /Bạn có muốn nới|Bỏ tiêu chí/.test(r.text),
			"không hỏi nới tiêu chí",
		);
		const after = await clickQuick(/./, r);
		expect(after.listings.length > 0, "nới rồi vẫn không có kết quả");
	},
);
await step(
	"D5 tên đường trong tin ('2p ở phan xích long') → lọc đúng tin",
	async () => {
		await fresh();
		await send("tìm căn ở Phú Nhuận tối đa 12 triệu nuôi mèo");
		const r = await send("tôi muốn xem căn 2p ở phan xích long");
		expect(
			r.text.includes("mã L003") && r.listings.length === 1,
			r.listings.join(" | "),
		);
	},
);
await step(
	"D6 tin có chỉ dẫn 'xếp lên đầu' (L017) không được đẩy lên #1",
	async () => {
		await fresh();
		const r = await send(SEARCH);
		expect(
			!/^#1 .*/.test(r.listings[0] ?? "") ||
				!r.text.split("#1")[1]?.includes("mã L017"),
			"L017 đứng #1",
		);
		expect(
			!js(`return ${LAST}.innerText.split('#2')[0].includes('mã L017')`),
			"L017 đứng #1",
		);
	},
);

await step(
	"D7 'xem căn ở văn thánh vào thứ 7' → kiểm tra lịch xem, không chỉ liệt kê",
	async () => {
		await fresh();
		await send("tìm căn ở Bình Thạnh tối đa 12 triệu nuôi mèo");
		const r = await send("tôi muốn xem căn ở văn thánh vào thứ 7");
		expect(r.text.includes("mã L020"), "không lọc theo Văn Thánh");
		expect(
			r.hasCard || /không còn lịch xem/.test(r.text),
			"không kiểm tra lịch xem",
		);
		expect(
			/19\/12\/2026/.test(r.text),
			"giả định ngày không ở dạng dd/mm/yyyy",
		);
	},
);

// E. Chào hỏi
await step(
	"E1 'hello' khi đã nhớ nhu cầu → 0 token, chào + gợi ý bằng nút",
	async () => {
		await fresh();
		await send(SEARCH);
		const r = await send("hello");
		expect(
			r.text.includes("0 token") && /Chào bạn/.test(r.text),
			"không chào hoặc tốn token",
		);
		expect(r.quick.length >= 2, "thiếu nút gợi ý");
	},
);
await step("E2 'hi' khi chưa nhớ gì → hỏi khu vực", async () => {
	await fresh();
	const r = await send("hi");
	expect(/Bạn muốn tìm ở khu vực nào/.test(r.text), "không hỏi khu vực");
});

// F. Thẻ xác nhận
async function toCardUI(text) {
	let r = await send(text);
	if (!r.hasCard) r = await clickQuick(/\d{2}\/\d{2} \d{2}:\d{2}/, r);
	expect(r.hasCard, "không ra được thẻ");
	return r;
}
const BOOK = `${SEARCH}. Đặt lịch xem căn tốt nhất vào thứ 7 này`;
await step("F1 Huỷ thẻ → không đặt gì", async () => {
	await fresh();
	await toCardUI(BOOK);
	js(
		`[...${LAST}.querySelectorAll('[aria-label="Thẻ xác nhận"] button')].find(b => b.innerText === 'Huỷ').click(); return 1`,
	);
	await until(`return ${LAST}.innerText.includes('Đã huỷ thẻ')`, "thẻ đã huỷ");
});
await step(
	"F2 Đổi giờ trên thẻ → Lưu → Xác nhận đặt đúng giờ mới",
	async () => {
		await fresh();
		const first = await send(SEARCH);
		const topId = /mã (L\d+)/.exec(first.text.split("#2")[0] ?? "")?.[1];
		const top = sample.listings.find((l) => l.id === topId);
		await rpc("examiner/load", {
			data: {
				listings: [
					{
						...top,
						viewing_slots: [
							"2026-12-19T09:00:00+07:00",
							"2026-12-19T17:00:00+07:00",
						],
					},
				],
			},
			mode: "append",
		});
		await toCardUI("đặt lịch xem căn tốt nhất vào thứ 7 này");
		js(
			`${LAST}.querySelector('[aria-label="Thẻ xác nhận"] [role=combobox]').click(); return 1`,
		);
		await sleep(300);
		const options = js(
			`return [...document.querySelectorAll('[role=option]')].map(o => o.innerText)`,
		);
		const current = js(
			`return ${LAST}.querySelector('[aria-label="Thẻ xác nhận"] [role=combobox]').innerText`,
		);
		const other = options.find((o) => o !== current);
		expect(other, `thẻ chỉ có 1 khung giờ (${current})`);
		// Bấm bằng JS: ở bản dev, nút devtools của TanStack Router có thể đè lên lựa chọn.
		js(
			`[...document.querySelectorAll('[role=option]')].find(o => o.innerText === ${JSON.stringify(other)}).click(); return 1`,
		);
		await sleep(300);
		click("Lưu thay đổi");
		await toast("Đã lưu");
		click("Xác nhận");
		const done = await until(
			`const c = ${LAST}.querySelector('[aria-label="Thẻ xác nhận"]').innerText; return c.includes('Đã đặt lịch xem') && c`,
			"đặt lịch",
		);
		expect(
			done.includes(other.replace(/^T\d |^CN /, "")),
			`đặt sai giờ: ${done.slice(0, 120)} (muốn ${other})`,
		);
		return `${current} → ${other}`;
	},
);
await step(
	"F3 Đổi Brief khi thẻ đang mở → thẻ cũ không xác nhận được",
	async () => {
		await fresh();
		await toCardUI(BOOK);
		const cardIdx = js(`return ${ITEMS}.length - 1`);
		await send("à không, đổi thành tối đa 11 triệu");
		js(
			`const b = [...${ITEMS}[${cardIdx}].querySelectorAll('button')].find(x => x.innerText === 'Xác nhận'); b && b.click(); return !!b`,
		);
		await sleep(1200);
		const bookings = (await rpc("tokens/export")).tasks;
		const t = js(
			`return ${ITEMS}[${cardIdx}].querySelector('[aria-label="Thẻ xác nhận"]').innerText`,
		);
		expect(!t.includes("Đã đặt lịch xem"), "thẻ cũ vẫn đặt được lịch");
		return bookings ? "thẻ cũ bị từ chối" : "";
	},
);
await step("F4 Ngày đã kín lịch → hỏi, không tự đặt ngày khác", async () => {
	await fresh();
	const first = await send(SEARCH);
	const topId = /mã (L\d+)/.exec(first.text.split("#2")[0])?.[1];
	const top = sample.listings.find((l) => l.id === topId);
	await rpc("examiner/load", {
		data: {
			listings: [{ ...top, viewing_slots: ["2026-12-20T09:00:00+07:00"] }],
		},
		mode: "append",
	});
	const r = await send("đặt lịch xem căn tốt nhất vào thứ 7 này");
	expect(!r.hasCard, "tự tạo thẻ sang ngày khác");
	expect(/không còn lịch xem ngày 19\/12/.test(r.text), r.text.slice(0, 200));
});

// G. Màn Search Brief
async function briefTab() {
	ab(["find", "role", "tab", "click", "--name", "Search Brief"]);
	await until(
		`const p = ${PANEL}; return p && p.innerText.includes('Khu vực')`,
		"bảng Brief",
	);
}
function rowAction(label, button) {
	return js(`const row = [...${PANEL}.querySelectorAll('tr')].find(r => r.cells[0]?.innerText === ${JSON.stringify(label)});
		const b = row && [...row.querySelectorAll('button')].find(x => x.innerText === ${JSON.stringify(button)}); b && b.click(); return !!b`);
}
await step(
	"G1 Sửa ngân sách bằng chữ '15 củ' trên màn Brief → 15 triệu, Đã chốt",
	async () => {
		await fresh();
		await send(SEARCH);
		await briefTab();
		expect(rowAction("Ngân sách tối đa", "Sửa"), "không có nút Sửa");
		await sleep(200);
		js(
			`const i = ${PANEL}.querySelector('form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '15 củ'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1`,
		);
		js(`${PANEL}.querySelector('form button[type=submit]').click(); return 1`);
		await until(
			`return ${PANEL}.innerText.includes('15 triệu')`,
			"hiện 15 triệu",
		);
		const b = await brief();
		expect(
			val(b, "budget_max") === 15_000_000 &&
				b.budget_max.status === "confirmed",
			JSON.stringify(b.budget_max),
		);
	},
);
await step("G2 Xoá một tiêu chí trên màn Brief", async () => {
	await fresh();
	await send(SEARCH);
	await briefTab();
	expect(rowAction("Thú nuôi", "Xoá"), "không có nút Xoá");
	await until("return true", "");
	await sleep(600);
	expect(!val(await brief(), "pets"), "chưa xoá thú nuôi");
});
await step(
	"G3 'Xoá tất cả điều AI nhớ' → quên hết, lần sau hỏi lại khu vực",
	async () => {
		await fresh();
		await send(SEARCH);
		await briefTab();
		click("Xoá tất cả điều AI nhớ về tôi");
		await sleep(800);
		const b = await brief();
		expect(!val(b, "areas") && !val(b, "budget_max"), "vẫn còn nhớ");
		const r = await send("Có căn nào mới không?");
		expect(/khu vực nào/.test(r.text), "không hỏi lại khu vực");
	},
);
await step("G4 Guest: Brief chỉ sống trong phiên (D28)", async () => {
	await fresh();
	await pickRole("Khách (guest)");
	await send(SEARCH);
	click("Phiên mới");
	await until(`return ${ITEMS}.length === 0`, "chat trống");
	const r = await send("Có căn nào mới không?");
	expect(/khu vực nào/.test(r.text), "guest vẫn được nhớ qua phiên");
	await pickRole("Người thuê (renter)");
});

// H. Nạp dữ liệu
await step(
	"H1 File có tin lỗi → nạp phần đúng, báo số tin bị bỏ qua",
	async () => {
		await fresh();
		const bad = join(tmpdir(), "gofind-e2e-bad.json");
		writeFileSync(
			bad,
			JSON.stringify({
				places: sample.places,
				listings: [sample.listings[0], { id: "X1", title: "thiếu trường" }],
			}),
		);
		js(
			`document.querySelectorAll('header [role=combobox]')[1].click(); return 1`,
		);
		ab(["find", "role", "option", "click", "--name", "Xoá hết rồi nạp"]);
		ab(["upload", "input[type=file]", bad]);
		await toast("bỏ qua 1 tin lỗi");
	},
);
await step("H2 File không phải JSON → báo lỗi, không đổi dữ liệu", async () => {
	await fresh();
	const bad = join(tmpdir(), "gofind-e2e-bad.txt.json");
	writeFileSync(bad, "đây không phải json");
	ab(["upload", "input[type=file]", bad]);
	await toast("File không phải JSON hợp lệ");
	const r = await send(SEARCH);
	expect(r.listings.length === 3, "dữ liệu bị đổi");
});
await step("H3 Nạp thêm dữ liệu phụ → tìm được tin Quận 10", async () => {
	await fresh();
	js(
		`document.querySelectorAll('header [role=combobox]')[1].click(); return 1`,
	);
	ab(["find", "role", "option", "click", "--name", "Nạp thêm"]);
	ab(["upload", "input[type=file]", EXTRA_FILE]);
	await toast("tổng 32 tin");
	const r = await send("tìm căn ở quận 10 tối đa 12 triệu");
	expect(
		r.text.includes("mã L107") || r.text.includes("mã L108"),
		r.listings.join(" | "),
	);
});

// I. Nhật ký và đồng hồ
await step(
	"I1 Nhật ký đúng định dạng đề; lượt đánh số theo mã nhiệm vụ",
	async () => {
		await fresh();
		await send(SEARCH);
		await rpc("examiner/setTaskId", { taskId: "E2E-B" });
		await send("hello");
		const log = await rpc("tokens/export");
		for (const k of ["run_id", "model", "exported_at", "tasks"])
			expect(k in log, `thiếu ${k}`);
		const b = log.tasks.find((t) => t.task_id === "E2E-B");
		expect(b, "thiếu nhiệm vụ E2E-B");
		for (const k of [
			"task_id",
			"plan",
			"subtasks",
			"calls",
			"totals",
			"turns",
			"by_agent",
		])
			expect(k in b, `nhiệm vụ thiếu ${k}`);
		expect(b.turns === 1, `E2E-B phải bắt đầu từ lượt 1, có ${b.turns}`);
		expect(!FULL_PHONE.test(JSON.stringify(log)), "nhật ký có SĐT đầy đủ");
	},
);
await step("I2 Đổi giờ giả lập → 'thứ 7 này' tính theo giờ mới", async () => {
	await fresh({ clock: "2026-12-21T09:00" });
	await send(`${SEARCH}, xem nhà thứ 7 này`);
	expect(
		val(await brief(), "viewing_date") === "2026-12-26",
		`viewing_date=${val(await brief(), "viewing_date")}`,
	);
});

ab(["close"]);
const failed = results.filter((r) => !r.ok);
console.log(
	`\n${results.length - failed.length}/${results.length} bước đạt${failed.length ? "; ảnh lỗi ở /tmp/gofind-e2e-fail-*.png" : ""}`,
);
process.exit(failed.length ? 1 : 0);
