import {
	type Database,
	type LoadMode,
	loadData,
	newSession,
	resetAll,
	setClock,
	setSettings,
} from "@hoanghuy-test-mid/db";
import { safeError } from "@hoanghuy-test-mid/llm";
import { ORPCError } from "@orpc/server";

import { settingsService } from "../settings/settings.service";

// Công cụ cho giám khảo: nạp dữ liệu, phiên mới, reset, đổi vai, đặt giờ, mã nhiệm vụ.

export const examinerService = {
	async load(db: Database, data: unknown, mode: LoadMode) {
		try {
			return await loadData(db, data, mode);
		} catch (e) {
			throw new ORPCError("BAD_REQUEST", {
				message: `File không đúng định dạng: ${safeError(e).message}`,
			});
		}
	},

	/** Giữ bộ nhớ người dùng, xoá tầng phiên. */
	async newSession(db: Database) {
		await newSession(db);
		return settingsService.view(db);
	},

	/** Xoá mọi state, giữ listings. API Key trong RAM không bị đụng tới. */
	async reset(db: Database) {
		await resetAll(db);
		return settingsService.view(db);
	},

	/** Đổi vai = đổi người dùng → phiên mới (bộ nhớ hồ sơ của từng vai vẫn giữ). */
	async setRole(
		db: Database,
		role: "guest" | "renter" | "owner",
		ownerId: string | null,
	) {
		await setSettings(db, { role, ownerId: role === "owner" ? ownerId : null });
		await newSession(db);
		return settingsService.view(db);
	},

	async setClock(db: Database, value: string | null) {
		try {
			await setClock(db, value);
		} catch {
			throw new ORPCError("BAD_REQUEST", {
				message: "Thời điểm không hợp lệ (vd 2026-12-16T10:00).",
			});
		}
		return settingsService.view(db);
	},

	/** Mọi lần gọi model sau đó gắn với mã này cho tới khi đổi mã. */
	async setTaskId(db: Database, taskId: string) {
		await setSettings(db, { taskId });
		return settingsService.view(db);
	},
};
