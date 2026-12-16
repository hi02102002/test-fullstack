import { containsPhone, maskPhonesInText } from "@hoanghuy-test-mid/core";
import {
	type CallContext,
	type CallSink,
	callStructured,
} from "@hoanghuy-test-mid/llm";
import { z } from "zod";

export const RESPONDER_SYSTEM =
	"Bạn viết lại câu trả lời của trợ lý tìm nhà thuê GoFind cho tự nhiên, thân thiện, xưng 'mình' gọi 'bạn', tiếng Việt, tối đa 120 từ. Giữ nguyên mọi dữ kiện: tên căn, giá, diện tích, khu vực, khoảng cách, ngày giờ, số lượng. Không thêm thông tin mới, không hứa điều chưa làm, không ghi số điện thoại. Không lặp lại câu hỏi cuối (giao diện đã hiện riêng). Gọi tool emit_reply đúng 1 lần.";

const ReplySchema = z.object({ text: z.string().min(10).max(1500) });

export async function naturalize(input: {
	text: string;
	mustKeep: string[];
	callCtx: CallContext;
	sink: CallSink;
}): Promise<{ text: string | null; tokens: number }> {
	const res = await callStructured({
		ctx: input.callCtx,
		sink: input.sink,
		system: RESPONDER_SYSTEM,
		prompt: `<draft>${maskPhonesInText(input.text)}</draft>`,
		schema: ReplySchema,
		toolName: "emit_reply",
		toolDescription: "Câu trả lời đã viết lại",
		maxOutputTokens: 350,
		maxInputTokens: 900,
		retries: 0,
		mock: () => ({ text: input.text }),
	});
	const out = res.data?.text ?? null;
	const ok =
		out !== null &&
		!containsPhone(out) &&
		input.mustKeep.every((k) => out.includes(k));
	return { text: ok ? out : null, tokens: res.tokens };
}
