import { randomUUID } from "node:crypto";

import type { Role, Viewer } from "@hoanghuy-test-mid/core";
import { vnDate } from "@hoanghuy-test-mid/core";
import { eq, sql } from "drizzle-orm";

import type { Database } from "#/index";
import { appSettings } from "#/schema";

// Cài đặt của buổi chạy. Lưu ý: API Key KHÔNG BAO GIỜ nằm ở đây (chỉ trong RAM, packages/llm).

export const RENTER_ID = "R001";

export type Settings = {
	/** Đồng hồ giả lập = giờ thật + offset. */
	clockOffsetMs: number;
	taskId: string;
	runId: string;
	role: Role;
	ownerId: string | null;
	sessionId: string | null;
	/** Dùng model viết lại câu trả lời cho tự nhiên hơn, thay vì trả lời theo logic. */
	naturalReplies: boolean;
};

const DEFAULTS = (): Settings => ({
	clockOffsetMs: 0,
	taskId: "UNTAGGED",
	runId: newRunId(),
	role: "renter",
	ownerId: null,
	sessionId: null,
	naturalReplies: false,
});

export function newRunId(now = new Date()): string {
	return `${vnDate(now)}-${randomUUID().slice(0, 8)}`;
}

export async function getSettings(db: Database): Promise<Settings> {
	const rows = await db.select().from(appSettings);
	const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
	const d = DEFAULTS();
	const s: Settings = { ...d, ...(stored as Partial<Settings>) };
	if (!stored.runId) await setSettings(db, { runId: s.runId });
	return s;
}

export async function setSettings(
	db: Database,
	patch: Partial<Settings>,
): Promise<void> {
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		if (value === null) {
			await db.delete(appSettings).where(eq(appSettings.key, key));
			continue;
		}
		await db
			.insert(appSettings)
			.values({ key, value: value as never })
			.onConflictDoUpdate({
				target: appSettings.key,
				set: { value: value as never, updatedAt: sql`now()` },
			});
	}
}

export function nowFrom(s: Pick<Settings, "clockOffsetMs">): Date {
	return new Date(Date.now() + s.clockOffsetMs);
}

export async function now(db: Database): Promise<Date> {
	return nowFrom(await getSettings(db));
}

/** Đặt "bây giờ" theo giờ VN, ví dụ "2026-12-16T10:00" hoặc ISO đầy đủ. Đồng hồ chạy tiếp từ mốc đó. */
export async function setClock(
	db: Database,
	vnLocal: string | null,
): Promise<Date> {
	if (!vnLocal) {
		await setSettings(db, { clockOffsetMs: 0 });
		return new Date();
	}
	const iso = /[+-]\d{2}:\d{2}$|Z$/.test(vnLocal)
		? vnLocal
		: `${vnLocal.length === 16 ? `${vnLocal}:00` : vnLocal}+07:00`;
	const target = new Date(iso);
	if (Number.isNaN(target.getTime())) throw new Error("invalid clock value");
	await setSettings(db, { clockOffsetMs: target.getTime() - Date.now() });
	return target;
}

export function viewerOf(
	s: Pick<Settings, "role" | "ownerId" | "sessionId">,
): Viewer {
	if (s.role === "renter") return { role: "renter", id: RENTER_ID };
	if (s.role === "owner") return { role: "owner", id: s.ownerId };
	return { role: "guest", id: s.sessionId ? `guest:${s.sessionId}` : null };
}
