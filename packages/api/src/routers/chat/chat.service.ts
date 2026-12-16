import { handleAction, handleMessage, history } from "@hoanghuy-test-mid/agent";
import type { QuickAction } from "@hoanghuy-test-mid/core";
import type { Database } from "@hoanghuy-test-mid/db";

export const chatService = {
	send: (db: Database, text: string) => handleMessage(db, text),
	action: (db: Database, action: QuickAction, label: string) =>
		handleAction(db, action, label),
	history: (db: Database) => history(db),
};
