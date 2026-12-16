import { z } from "zod";

import { publicProcedure } from "#/index";

import { cardService } from "./index.service";

const TokenSchema = z.string().min(10).max(200);
const CardParamsSchema = z.object({
	listing_id: z.string().min(1).max(64),
	slot: z.string().min(10).max(40),
	message: z.string().max(600),
	send_message: z.boolean(),
});

export const cardRouter = {
	confirm: publicProcedure
		.input(z.object({ token: TokenSchema, params: CardParamsSchema }))
		.handler(({ context, input }) =>
			cardService.confirm(context.db, input.token, input.params),
		),
	revise: publicProcedure
		.input(z.object({ token: TokenSchema, params: CardParamsSchema }))
		.handler(({ context, input }) =>
			cardService.revise(context.db, input.token, input.params),
		),
	cancel: publicProcedure
		.input(z.object({ token: TokenSchema }))
		.handler(({ context, input }) =>
			cardService.cancel(context.db, input.token),
		),
};
