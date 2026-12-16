import { createAuth } from "@hoanghuy-test-mid/auth";
import { createDb } from "@hoanghuy-test-mid/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);
export const auth = createAuth(ENV, db);
