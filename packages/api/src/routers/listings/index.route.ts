import { publicProcedure } from "#/index";

import { listingsService } from "./index.service";

export const listingsRouter = {
	all: publicProcedure.handler(({ context }) =>
		listingsService.all(context.db),
	),
	mine: publicProcedure.handler(({ context }) =>
		listingsService.mine(context.db),
	),
};
