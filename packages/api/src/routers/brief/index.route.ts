import { BRIEF_KEYS, type BriefKey } from "@hoanghuy-test-mid/core";
import { z } from "zod";

import { publicProcedure } from "#/index";

import { briefService } from "./index.service";

const BriefKeySchema = z.enum(BRIEF_KEYS as [BriefKey, ...BriefKey[]]);

export const briefRouter = {
	get: publicProcedure.handler(({ context }) => briefService.get(context.db)),
	update: publicProcedure
		.input(z.object({ key: BriefKeySchema, raw: z.string().max(120) }))
		.handler(({ context, input }) =>
			briefService.update(context.db, input.key, input.raw),
		),
	confirm: publicProcedure
		.input(z.object({ key: BriefKeySchema }))
		.handler(({ context, input }) =>
			briefService.confirm(context.db, input.key),
		),
	clear: publicProcedure
		.input(z.object({ key: BriefKeySchema }))
		.handler(({ context, input }) => briefService.clear(context.db, input.key)),
	clearAll: publicProcedure.handler(({ context }) =>
		briefService.clearAll(context.db),
	),
};
