import { dbCallSink } from "@hoanghuy-test-mid/agent";
import { vnDate, vnParts } from "@hoanghuy-test-mid/core";
import {
	createListingService,
	currentSession,
	type Database,
	getSettings,
	nowFrom,
	setSettings,
} from "@hoanghuy-test-mid/db";
import {
	clearKey,
	publicConfig,
	safeError,
	setModelConfig,
	testConnection,
} from "@hoanghuy-test-mid/llm";
import { ORPCError } from "@orpc/server";

// Cài đặt model (BYOK). API Key chỉ sống trong RAM của packages/llm; ở đây chỉ trả dạng che.

export const settingsService = {
	/** Trạng thái hiện tại cho thanh giám khảo + màn Cài đặt. Không bao giờ chứa API Key. */
	async view(db: Database) {
		const s = await getSettings(db);
		const session = await currentSession(db);
		const now = nowFrom(s);
		const vn = vnParts(now);
		const owners = await createListingService(db).ownerIds();
		return {
			model: publicConfig(),
			role: s.role,
			owner_id: s.ownerId,
			owners,
			viewer: session.viewer,
			task_id: s.taskId,
			natural_replies: s.naturalReplies,
			run_id: s.runId,
			session_id: session.id,
			clock: {
				iso: now.toISOString(),
				vn: `${vnDate(now)}T${String(vn.hh).padStart(2, "0")}:${String(vn.mm).padStart(2, "0")}`,
				simulated: s.clockOffsetMs !== 0,
			},
		};
	},

	async setModel(
		db: Database,
		input: { baseURL: string; model: string; apiKey?: string },
	) {
		try {
			setModelConfig(input);
		} catch (e) {
			// Không đưa input (có thể chứa khoá) vào lỗi.
			throw new ORPCError("BAD_REQUEST", {
				message: safeError(e, [input.apiKey]).message,
			});
		}
		return settingsService.view(db);
	},

	async setNaturalReplies(db: Database, enabled: boolean) {
		await setSettings(db, { naturalReplies: enabled });
		return settingsService.view(db);
	},

	async clearKey(db: Database) {
		clearKey();
		return settingsService.view(db);
	},

	/** Nút "Kiểm tra kết nối": một request rất nhỏ, vẫn được ghi vào nhật ký token. */
	async test(db: Database) {
		const s = await getSettings(db);
		const session = await currentSession(db);
		return testConnection(
			{
				runId: s.runId,
				taskId: s.taskId,
				sessionId: session.id,
				turn: session.state.turn,
				agent: "settings",
				purpose: "connection_test",
			},
			dbCallSink(db),
		);
	},
};
