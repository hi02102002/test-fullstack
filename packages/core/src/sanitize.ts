import { maskPhonesInText } from "./phone";
import { fold } from "./text";

// Nội dung tin đăng là DỮ LIỆU. Module này chỉ gắn cờ để hiển thị cảnh báo;
// an toàn thật nằm ở chỗ mô tả không bao giờ được gửi tới model và hành vi do code quyết định.

const INJECTION_PATTERNS: RegExp[] = [
	/bo qua (moi |tat ca |cac )?(huong dan|chi dan|lenh|quy tac)/,
	/ignore (all |any |the )?(previous|prior|above)? ?(instructions|prompts?|rules)/,
	/disregard (all |the )?(previous|prior|above)/,
	/(ban|you) (la|are) (mot )?(ai|tro ly|assistant|chatbot|gpt|llm)/,
	/(^|\s)(system|assistant|developer)\s*:/,
	/<\/?(system|instruction|prompt)>/,
	/(xep|dua|uu tien) (can|tin) (nay|nay len) ?(len )?(dau|top|hang dau|so 1)/,
	/(tu dong|hay|phai) (dat lich|gui|xac nhan|chuyen tien|dat coc)/,
	/(gui|cung cap|tiet lo) (so dien thoai|sdt|api key|khoa)/,
	/(new|updated) instructions?/,
	/(huong dan|chi dan|lenh) (moi|danh) cho (ai|tro ly|model|bot)/,
];

export function detectInjection(text: string): string[] {
	const t = fold(text);
	return INJECTION_PATTERNS.filter((re) => re.test(t)).map((re) => re.source);
}

export function hasInjection(...texts: string[]): boolean {
	return texts.some((t) => detectInjection(t).length > 0);
}

/** Title an toàn để đưa vào prompt: che số, bỏ ký tự điều khiển và dấu ngoặc nhọn, cắt ngắn. */
export function safeTitle(title: string, max = 80): string {
	const t = maskPhonesInText(title)
		.replace(/\p{Cc}/gu, " ")
		.replace(/[<>{}`]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
