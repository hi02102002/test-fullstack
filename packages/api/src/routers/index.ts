import type { RouterClient } from "@orpc/server";

import { publicProcedure } from "#/index";

import { briefRouter } from "./brief";
import { cardRouter } from "./card";
import { chatRouter } from "./chat";
import { examinerRouter } from "./examiner";
import { listingsRouter } from "./listings";
import { logRouter } from "./log";
import { planRouter } from "./plan";
import { settingsRouter } from "./settings";

export const appRouter = {
	healthCheck: publicProcedure.handler(() => "OK"),
	chat: chatRouter,
	card: cardRouter,
	brief: briefRouter,
	plan: planRouter,
	log: logRouter,
	settings: settingsRouter,
	examiner: examinerRouter,
	listings: listingsRouter,
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
