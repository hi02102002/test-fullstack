import type { Context as ApiContext } from "@hoanghuy-test-mid/api/context";

import { db, ready } from "./services";

export async function createContext(_opts: {
	req: Request;
}): Promise<ApiContext> {
	await ready;
	return { db };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
