import {
	applyPatch,
	type BriefKey,
	type BriefPatch,
	clearCriterion,
	confirmCriterion,
	emptyBrief,
	findAreas,
	findMoney,
	findPlace,
	type Place,
	parseAmount,
	parseDateTime,
	requiredMissing,
	type SearchBrief,
} from "@hoanghuy-test-mid/core";
import {
	createListingService,
	currentSession,
	type Database,
	getBrief,
	getSettings,
	nowFrom,
	saveBrief,
	schema,
} from "@hoanghuy-test-mid/db";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

// Màn Search Brief: xem, sửa, xác nhận, xoá từng tiêu chí.
// Giá trị user gõ ("12 củ", "thứ 7 tuần sau") được chuẩn hoá bằng parser của core, không qua model.

type ParsedValue = { ok: true; value: unknown } | { ok: false; error: string };

export function parseBriefInput(
	key: BriefKey,
	raw: string,
	ctx: { now: Date; areas: string[]; places: Place[] },
): ParsedValue {
	const t = raw.trim();
	if (!t) return { ok: false, error: "Giá trị trống." };
	switch (key) {
		case "areas": {
			const parts = t
				.split(/[,;]| hoặc | và /u)
				.map((s) => s.trim())
				.filter(Boolean);
			const known = parts.flatMap((p) => findAreas(p, ctx.areas));
			const unknown = parts.filter((p) => findAreas(p, ctx.areas).length === 0);
			if (!known.length)
				return {
					ok: false,
					error: `Chưa có tin ở khu vực: ${unknown.join(", ")}`,
				};
			return { ok: true, value: [...new Set(known)] };
		}
		case "budget_max":
		case "budget_min": {
			const v = parseAmount(t) ?? findMoney(t)[0]?.value ?? null;
			return v
				? { ok: true, value: v }
				: {
						ok: false,
						error: `Không hiểu số tiền "${t}" (vd: 12 triệu, 10 củ, 1 tỏi 2).`,
					};
		}
		case "bedrooms":
		case "size_min": {
			const n = /(\d+)/.exec(t)?.[1];
			return n
				? { ok: true, value: Number(n) }
				: { ok: false, error: "Cần một con số." };
		}
		case "pets": {
			const pets = [
				/(mèo|meo|cat)/iu.test(t) && "cat",
				/(chó|cho|dog|cún)/iu.test(t) && "dog",
			].filter(Boolean);
			return pets.length
				? { ok: true, value: pets }
				: { ok: false, error: 'Nhập "mèo" và/hoặc "chó".' };
		}
		case "anchor_place": {
			const p = ctx.places.find((x) => x.id === t) ?? findPlace(t, ctx.places);
			return p
				? { ok: true, value: p.id }
				: { ok: false, error: `Chưa có dữ liệu vị trí cho "${t}".` };
		}
		case "move_in_date":
		case "viewing_date": {
			const d = /^\d{4}-\d{2}-\d{2}$/.test(t)
				? t
				: parseDateTime(t, ctx.now)?.date;
			return d
				? { ok: true, value: d }
				: { ok: false, error: `Không hiểu ngày "${t}".` };
		}
		case "viewing_time": {
			const d = /^\d{2}:\d{2}$/.test(t)
				? { time: t, part: null }
				: parseDateTime(t, ctx.now);
			const v = d?.time ?? d?.part;
			return v
				? { ok: true, value: v }
				: { ok: false, error: `Không hiểu giờ "${t}".` };
		}
	}
}

async function load(db: Database) {
	const s = await getSettings(db);
	const session = await currentSession(db);
	const now = nowFrom(s);
	const brief = await getBrief(db, session.viewer, session.id, now);
	return { session, now, brief };
}

async function save(db: Database, brief: SearchBrief) {
	const { session } = await load(db);
	await saveBrief(db, session.viewer, session.id, brief);
	return briefService.get(db);
}

export const briefService = {
	async get(db: Database) {
		const { session, brief } = await load(db);
		return {
			brief,
			required_missing: requiredMissing(brief),
			/** Guest: Brief chỉ sống trong phiên; renter/owner: bộ nhớ hồ sơ. */
			scope: session.viewer.role === "guest" ? "session" : "profile",
		};
	},

	async update(db: Database, key: BriefKey, raw: string) {
		const { session, now, brief } = await load(db);
		const svc = createListingService(db);
		const [listings, places] = await Promise.all([
			svc.all({ role: "system_model", id: null }),
			svc.places(),
		]);
		const parsed = parseBriefInput(key, raw, {
			now,
			areas: [
				...new Set(
					listings.filter((l) => l.status === "active").map((l) => l.area),
				),
			],
			places,
		});
		if (!parsed.ok)
			throw new ORPCError("BAD_REQUEST", { message: parsed.error });
		const next = applyPatch(
			brief,
			[{ key, value: parsed.value, source: "user_edit", raw } as BriefPatch],
			{ now, turn: session.state.turn },
		).brief;
		return save(db, next);
	},

	async confirm(db: Database, key: BriefKey) {
		const { session, now, brief } = await load(db);
		return save(
			db,
			confirmCriterion(brief, key, { now, turn: session.state.turn }),
		);
	},

	async clear(db: Database, key: BriefKey) {
		const { brief } = await load(db);
		return save(db, clearCriterion(brief, key));
	},

	/** "Xoá tất cả điều AI nhớ": Brief + danh sách đã xem. */
	async clearAll(db: Database) {
		const { session } = await load(db);
		if (session.viewer.id)
			await db
				.delete(schema.seenListings)
				.where(eq(schema.seenListings.userId, session.viewer.id));
		return save(db, emptyBrief());
	},
};
