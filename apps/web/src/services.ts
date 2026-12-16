import { createDb } from "@hoanghuy-test-mid/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);
