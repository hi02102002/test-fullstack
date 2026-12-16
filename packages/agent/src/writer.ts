import {
	containsPhone,
	formatVnd,
	type Listing,
	maskPhonesInText,
	type PetKind,
	safeTitle,
} from "@hoanghuy-test-mid/core";
import {
	type CallContext,
	type CallSink,
	callStructured,
} from "@hoanghuy-test-mid/llm";
import { z } from "zod";

// Soạn tin cho chủ nhà. Chỉ gửi các trường cần thiết (không gửi mô tả tin đăng, không có SĐT).
// Bản nháp luôn có placeholder {thoi_gian} để đổi giờ trên thẻ mà không phải gọi lại model.

export const TIME_PLACEHOLDER = "{thoi_gian}";

export const DraftSchema = z.object({
	text: z.string().min(20).max(600),
	q: z.array(z.string().max(120)).max(3).default([]),
});

export const WRITER_SYSTEM =
	"Bạn soạn tin nhắn tiếng Việt lịch sự, ngắn (tối đa 80 từ) từ người thuê gửi chủ nhà để hẹn xem nhà. Bắt buộc giữ nguyên chuỗi {thoi_gian} ở chỗ nói thời gian xem. Không bịa thông tin ngoài dữ liệu được cho. Không ghi số điện thoại. Gọi tool emit_draft đúng 1 lần; q là câu hỏi muốn hỏi chủ nhà (nếu có).";

export type Draft = {
	text: string;
	questions: string[];
	degraded: boolean;
	mode: "live" | "mock";
	tokens: number;
};

function petQuestion(
	pets: PetKind[] | null,
	policy: Listing["pet_policy"],
): string | null {
	if (!pets?.length) return null;
	const name = pets.map((p) => (p === "cat" ? "mèo" : "chó")).join(" và ");
	if (policy === "unknown")
		return `Cho em hỏi nhà mình có cho nuôi ${name} không ạ?`;
	return `Em có nuôi ${name}, mong anh/chị xác nhận lại giúp em là nuôi được ạ.`;
}

const dmy = (date: string) => date.split("-").reverse().join("/");

export function templateDraft(
	l: Listing,
	pets: PetKind[] | null,
	moveIn: string | null = null,
): { text: string; questions: string[] } {
	const q = petQuestion(pets, l.pet_policy);
	const greet = l.contact.name ? `Chào ${l.contact.name},` : "Chào anh/chị,";
	const text = [
		greet,
		`em thấy tin "${safeTitle(l.title, 60)}" (${l.area}, ${formatVnd(l.price_vnd)}/tháng).`,
		`Em muốn hẹn xem nhà vào ${TIME_PLACEHOLDER}.`,
		moveIn ? `Em dự định dọn vào khoảng ${dmy(moveIn)}.` : "",
		q ?? "",
		"Anh/chị xác nhận giúp em nhé. Em cảm ơn ạ!",
	]
		.filter(Boolean)
		.join(" ");
	return { text, questions: q ? [q] : [] };
}

export function validDraft(text: string): boolean {
	return (
		text.includes(TIME_PLACEHOLDER) &&
		!containsPhone(text) &&
		text.length <= 600
	);
}

export async function writeDraft(input: {
	listing: Listing;
	pets: PetKind[] | null;
	/** Ngày dọn vào trong Brief (YYYY-MM-DD), nếu có. */
	moveIn?: string | null;
	purpose: string;
	degrade: boolean;
	callCtx: CallContext;
	sink: CallSink;
}): Promise<Draft> {
	const tpl = templateDraft(input.listing, input.pets, input.moveIn ?? null);
	if (input.degrade) return { ...tpl, degraded: true, mode: "mock", tokens: 0 };

	const l = input.listing;
	const pets =
		input.pets?.map((p) => (p === "cat" ? "mèo" : "chó")).join(", ") || "không";
	const prompt = [
		`chu_nha: ${l.contact.name || "anh/chị"}`,
		`can: ${safeTitle(l.title, 60)}`,
		`khu: ${l.area}`,
		`gia: ${formatVnd(l.price_vnd)}/tháng`,
		`nuoi: ${pets}${l.pet_policy === "unknown" ? " (chưa rõ nhà có cho nuôi không)" : ""}`,
		input.moveIn ? `don_vao: ${dmy(input.moveIn)}` : "",
		`muc_dich: ${input.purpose}`,
	]
		.filter(Boolean)
		.join("\n");

	const res = await callStructured({
		ctx: input.callCtx,
		sink: input.sink,
		system: WRITER_SYSTEM,
		prompt,
		schema: DraftSchema,
		toolName: "emit_draft",
		toolDescription: "Bản nháp tin nhắn gửi chủ nhà",
		maxOutputTokens: 200,
		maxInputTokens: 600,
		retries: 1,
		mock: () => ({ text: tpl.text, q: tpl.questions }),
	});
	const text = res.data ? maskPhonesInText(res.data.text) : null;
	if (text && validDraft(text)) {
		return {
			text,
			questions: res.data?.q ?? [],
			degraded: false,
			mode: res.mode,
			tokens: res.tokens,
		};
	}
	// Model trả sai (thiếu placeholder, có số…) → dùng template, đánh degraded.
	return {
		...tpl,
		degraded: res.mode === "live",
		mode: res.mode,
		tokens: res.tokens,
	};
}
