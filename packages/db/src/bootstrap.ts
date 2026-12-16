import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import type { Database } from "./index";
import { loadData } from "./repo/listings";
import { listings } from "./schema";

// Khởi động trong container: áp migration SQL đã commit, rồi nạp dữ liệu mẫu nếu DB chưa có tin nào.
// Chạy một lần khi tiến trình server khởi động (GOFIND_BOOTSTRAP=1); mọi request chờ bước này xong.

export async function bootstrap(
	db: Database,
	opts: {
		migrationsFolder: string;
		seedFile?: string | null;
		retries?: number;
	},
): Promise<{ migrated: true; seeded: number | null }> {
	const retries = opts.retries ?? 30;
	for (let i = 0; ; i++) {
		try {
			await db.execute(sql`select 1`);
			break;
		} catch (e) {
			if (i >= retries) throw e;
			await new Promise((r) => setTimeout(r, 1000));
		}
	}
	await migrate(db, { migrationsFolder: opts.migrationsFolder });

	let seeded: number | null = null;
	if (opts.seedFile) {
		const [row] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(listings);
		if ((row?.n ?? 0) === 0) {
			const report = await loadData(
				db,
				JSON.parse(readFileSync(opts.seedFile, "utf8")),
				"replace",
			);
			seeded = report.total_listings;
		}
	}
	return { migrated: true, seeded };
}
