import type { client } from "@/utils/orpc";

export type SettingsView = Awaited<ReturnType<typeof client.settings.get>>;
export type TurnResult = Awaited<ReturnType<typeof client.chat.send>>;
export type BriefView = Awaited<ReturnType<typeof client.brief.get>>;
export type LogSummary = Awaited<ReturnType<typeof client.tokens.summary>>;
export type ConfirmCardView = NonNullable<TurnResult["card"]>;
export type QuickReply = NonNullable<
	TurnResult["question"]
>["quick_replies"][number];

const VN_OFFSET = 7 * 3_600_000;
const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Giờ Việt Nam, không phụ thuộc múi giờ của trình duyệt: "T7 19/12 09:00". */
export function vnDateTime(iso: string): string {
	const d = new Date(new Date(iso).getTime() + VN_OFFSET);
	return `${DOW[d.getUTCDay()]} ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function vnd(n: number): string {
	if (n >= 1e9)
		return `${String(Math.round((n / 1e9) * 100) / 100).replace(".", ",")} tỷ`;
	if (n >= 1e6)
		return `${String(Math.round((n / 1e6) * 100) / 100).replace(".", ",")} triệu`;
	return `${n.toLocaleString("vi-VN")} đ`;
}

export const PET_LABEL: Record<string, string> = {
	cat_ok: "Cho nuôi mèo",
	dog_ok: "Cho nuôi chó",
	all_ok: "Cho nuôi thú",
	none: "Không nuôi thú",
	unknown: "Chưa rõ thú nuôi",
};

export function errorMessage(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
