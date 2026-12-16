import {
	type CardParams,
	cancelCard,
	confirmCard,
	reviseCard,
} from "@hoanghuy-test-mid/agent";
import type { Database } from "@hoanghuy-test-mid/db";

// Hành động cam kết chỉ đi qua thẻ xác nhận (cổng ở packages/agent/src/actions.ts).
export const cardService = {
	confirm: (db: Database, token: string, params: CardParams) =>
		confirmCard(db, token, params),
	revise: (db: Database, token: string, params: CardParams) =>
		reviseCard(db, token, params),
	cancel: (db: Database, token: string) => cancelCard(db, token),
};
