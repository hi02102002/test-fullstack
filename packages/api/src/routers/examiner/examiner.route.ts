import { z } from "zod";

import { publicProcedure } from "#/index";

import { examinerService } from "./examiner.service";

export const examinerRouter = {
	load: publicProcedure
		.input(z.object({ data: z.unknown(), mode: z.enum(["append", "replace"]) }))
		.handler(({ context, input }) =>
			examinerService.load(context.db, input.data, input.mode),
		),
	newSession: publicProcedure.handler(({ context }) =>
		examinerService.newSession(context.db),
	),
	reset: publicProcedure.handler(({ context }) =>
		examinerService.reset(context.db),
	),
	setRole: publicProcedure
		.input(
			z.object({
				role: z.enum(["guest", "renter", "owner"]),
				ownerId: z.string().max(64).nullable().optional(),
			}),
		)
		.handler(({ context, input }) =>
			examinerService.setRole(context.db, input.role, input.ownerId ?? null),
		),
	setClock: publicProcedure
		.input(z.object({ value: z.string().max(40).nullable() }))
		.handler(({ context, input }) =>
			examinerService.setClock(context.db, input.value),
		),
	setTaskId: publicProcedure
		.input(z.object({ taskId: z.string().trim().min(1).max(40) }))
		.handler(({ context, input }) =>
			examinerService.setTaskId(context.db, input.taskId),
		),
};
