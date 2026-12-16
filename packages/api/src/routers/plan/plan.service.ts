import {
	currentSession,
	type Database,
	getSettings,
	schema,
} from "@hoanghuy-test-mid/db";
import { desc, eq } from "drizzle-orm";

export const planService = {
	/** Kế hoạch mới nhất của phiên hiện tại, kèm trạng thái từng subtask. */
	async current(db: Database) {
		const session = await currentSession(db);
		const [row] = await db
			.select()
			.from(schema.plans)
			.where(eq(schema.plans.sessionId, session.id))
			.orderBy(desc(schema.plans.createdAt))
			.limit(1);
		return row ?? null;
	},

	/** Các kế hoạch của lần chạy hiện tại (lọc theo mã nhiệm vụ nếu có). */
	async list(db: Database, taskId?: string) {
		const s = await getSettings(db);
		const rows = await db
			.select()
			.from(schema.plans)
			.where(eq(schema.plans.runId, s.runId))
			.orderBy(desc(schema.plans.createdAt))
			.limit(50);
		return taskId ? rows.filter((r) => r.taskId === taskId) : rows;
	},
};
