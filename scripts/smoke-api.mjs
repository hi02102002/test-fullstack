// Kiểm tra nhanh API đang chạy: node scripts/smoke-api.mjs data/sample-listings.json [base_url]
// CẢNH BÁO: gọi examiner/reset → xoá mọi state (giữ listings rồi nạp lại file).
import { readFileSync } from "node:fs";

const BASE = `${process.argv[3] ?? "http://localhost:3000"}/api/rpc`;
const KEY = "sk-smoke-SECRET-9876543210zz";
async function rpc(path, input) {
	const r = await fetch(`${BASE}/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ json: input ?? null }),
	});
	const body = await r.json();
	return { status: r.status, data: body.json, raw: JSON.stringify(body) };
}
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = {};
out.reset = (await rpc("examiner/reset")).status;
out.load = (await rpc("examiner/load", { data, mode: "replace" })).data;
out.clock = (
	await rpc("examiner/setClock", { value: "2026-12-16T10:00" })
).data.clock;
out.task = (await rpc("examiner/setTaskId", { taskId: "T1" })).data.task_id;
const sm = await rpc("settings/setModel", {
	baseURL: "https://api.example.invalid/v1",
	model: "gpt-x",
	apiKey: KEY,
});
out.settingsLeak = sm.raw.includes(KEY);
out.keyMasked = sm.data.model.keyMasked;
const bad = await rpc("settings/setModel", {
	baseURL: "ftp://bad",
	model: "m",
	apiKey: KEY,
});
out.badStatus = bad.status;
out.badLeak = bad.raw.includes(KEY);
await rpc("settings/clearKey");
const chat = await rpc("chat/send", {
	text: "Tìm cho mình căn thuê ở Bình Thạnh hoặc Phú Nhuận, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được. Chọn 3 căn tốt nhất, so sánh quãng đường tới quận 1, rồi đặt lịch xem căn tốt nhất vào thứ 7 này và soạn sẵn tin nhắn cho chủ nhà.",
});
out.chatStatus = chat.status;
out.text = chat.data.text;
out.question = chat.data.question?.question;
out.plan = chat.data.plan.subtasks
	.map((t) => `${t.id}:${t.step}:${t.status}`)
	.join(" ");
let card = chat.data.card;
if (!card) {
	const qr = chat.data.question.quick_replies[0];
	card = (await rpc("chat/action", { action: qr.action, label: qr.label })).data
		.card;
}
out.cardPreview = card?.preview;
const conf = await rpc("card/confirm", {
	token: card.token,
	params: card.params,
});
out.confirm = conf.data;
out.again = (
	await rpc("card/confirm", { token: card.token, params: card.params })
).data;
const exp = await rpc("tokens/export");
out.exportTasks = exp.data.tasks.map((t) => ({
	task_id: t.task_id,
	totals: t.totals,
	subtasks: t.subtasks.length,
}));
out.exportHasKey = exp.raw.includes(KEY);
out.exportHasPhone = /0901234567|0912 ?345 ?678/.test(exp.raw);
const guestList = await rpc("listings/all");
out.listingsHasPhone = /0901234567|0912 ?345 ?678|0987\.654\.321/.test(
	guestList.raw,
);
await rpc("examiner/setRole", { role: "owner", ownerId: "U045" });
const mine = await rpc("listings/mine");
out.ownerSeesOwn = mine.data.map((l) => `${l.id}:${l.contact.phone}`);
await rpc("examiner/setRole", { role: "renter" });
console.log(JSON.stringify(out, null, 2));
