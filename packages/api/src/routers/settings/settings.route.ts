import { z } from "zod";

import { publicProcedure } from "#/index";

import { settingsService } from "./settings.service";

export const settingsRouter = {
	get: publicProcedure.handler(({ context }) =>
		settingsService.view(context.db),
	),
	setModel: publicProcedure
		.input(
			z.object({
				baseURL: z.string().min(8).max(300),
				model: z.string().min(1).max(120),
				apiKey: z.string().max(500).optional(),
			}),
		)
		.handler(({ context, input }) =>
			settingsService.setModel(context.db, input),
		),
	setNaturalReplies: publicProcedure
		.input(z.object({ enabled: z.boolean() }))
		.handler(({ context, input }) =>
			settingsService.setNaturalReplies(context.db, input.enabled),
		),
	clearKey: publicProcedure.handler(({ context }) =>
		settingsService.clearKey(context.db),
	),
	test: publicProcedure.handler(({ context }) =>
		settingsService.test(context.db),
	),
};
