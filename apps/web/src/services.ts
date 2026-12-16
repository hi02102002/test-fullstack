import { bootstrap, createDb } from "@hoanghuy-test-mid/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);

/**
 * Trong container (GOFIND_BOOTSTRAP=1): áp migration và nạp dữ liệu mẫu nếu DB trống, một lần khi
 * server khởi động. Khi chạy dev thì bỏ qua (schema đẩy bằng `pnpm db:push`).
 */
export const ready: Promise<unknown> =
	process.env.GOFIND_BOOTSTRAP === "1"
		? bootstrap(db, {
				migrationsFolder:
					process.env.GOFIND_MIGRATIONS_DIR ?? "packages/db/src/migrations",
				seedFile: process.env.GOFIND_SEED_FILE ?? null,
			}).then((r) => {
				console.log(
					`[bootstrap] migrations applied${r.seeded !== null ? `, seeded ${r.seeded} listings` : ""}`,
				);
				return r;
			})
		: Promise.resolve();
