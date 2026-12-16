import type { Session } from "@hoanghuy-test-mid/auth";
import type { Database } from "@hoanghuy-test-mid/db";

export type Context = {
  session: Session | null;
  db: Database;
};
