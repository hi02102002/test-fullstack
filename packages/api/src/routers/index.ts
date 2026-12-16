import type { RouterClient } from "@orpc/server";

import { publicProcedure } from "#/index";

import { briefRouter } from "./brief";
import { cardRouter } from "./card";
import { chatRouter } from "./chat";
import { examinerRouter } from "./examiner";
import { listingsRouter } from "./listings";
import { planRouter } from "./plan";
import { settingsRouter } from "./settings";
import { tokensRouter } from "./tokens";

export const appRouter = {
	healthCheck: publicProcedure.handler(() => "OK"),
	chat: chatRouter,
	card: cardRouter,
	brief: briefRouter,
	plan: planRouter,
	// "tokens" chứ không phải "log": extension chặn quảng cáo hay chặn URL chứa /log/.
	tokens: tokensRouter,
	settings: settingsRouter,
	examiner: examinerRouter,
	listings: listingsRouter,
};

export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
