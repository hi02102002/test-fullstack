import { z } from "zod";

import { publicProcedure } from "#/index";

import { logService } from "./index.service";

export const logRouter = {
	/** Token theo nhiệm vụ, theo lượt, theo agent cho màn Plan & Log. */
	summary: publicProcedure
		.input(z.object({ taskId: z.string().max(40).optional() }))
		.handler(({ context, input }) =>
			logService.summary(context.db, input.taskId),
		),
	/** Nhật ký đánh giá theo định dạng đề (không có API Key, không có SĐT đầy đủ). */
	export: publicProcedure.handler(({ context }) =>
		logService.export(context.db),
	),
};
