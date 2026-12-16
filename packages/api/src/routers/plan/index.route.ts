import { z } from "zod";

import { publicProcedure } from "#/index";

import { planService } from "./index.service";

export const planRouter = {
	current: publicProcedure.handler(({ context }) =>
		planService.current(context.db),
	),
	list: publicProcedure
		.input(z.object({ taskId: z.string().max(40).optional() }))
		.handler(({ context, input }) =>
			planService.list(context.db, input.taskId),
		),
};
