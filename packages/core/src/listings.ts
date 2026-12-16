import type { PetKind } from "./brief";
import { formatVnd } from "./money";
import {
	canSeeFullPhone,
	maskPhone,
	maskPhonesInText,
	type Viewer,
} from "./phone";
import type { Listing, PetPolicy, Place } from "./schema";
import { fold, phraseRegex } from "./text";
import { DAY_MS, daysBetween, parseVn, vnDate } from "./time";

// Khoảng cách

export const ROAD_FACTOR = 1.3;

export function haversineKm(
	a: { lat: number; lng: number },
	b: { lat: number; lng: number },
): number {
	const R = 6371;
	const rad = (d: number) => (d * Math.PI) / 180;
	const dLat = rad(b.lat - a.lat);
	const dLng = rad(b.lng - a.lng);
	const h =
		Math.sin(dLat / 2) ** 2 +
		Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(h));
}

export type Distance = {
	listing_id: string;
	straight_km: number;
	road_km_est: number;
};

export function distancesTo(listings: Listing[], place: Place): Distance[] {
	return listings.map((l) => {
		const km = haversineKm(l, place);
		return {
			listing_id: l.id,
			straight_km: Math.round(km * 10) / 10,
			road_km_est: Math.round(km * ROAD_FACTOR * 10) / 10,
		};
	});
}

// Địa điểm và khu vực

/** Tìm place được nhắc trong câu (tên hoặc alias, khớp cả cụm, ưu tiên cụm dài nhất). */
export function findPlace(text: string, places: Place[]): Place | null {
	const t = fold(text);
	let best: { place: Place; len: number } | null = null;
	for (const p of places) {
		for (const name of [p.name, ...p.aliases]) {
			const n = fold(name);
			if (n && phraseRegex(n).test(t) && (!best || n.length > best.len))
				best = { place: p, len: n.length };
		}
	}
	return best?.place ?? null;
}

/** Các khu vực (theo dữ liệu đang có) được nhắc trong câu. */
export function findAreas(text: string, knownAreas: string[]): string[] {
	const t = fold(text);
	return knownAreas.filter((a) => phraseRegex(fold(a)).test(t));
}

export function sameArea(a: string, b: string): boolean {
	return fold(a) === fold(b);
}

// Giá cũ, tin trùng

export const STALE_PRICE_DAYS = 30;

export function isStalePrice(
	l: Pick<Listing, "price_updated_at">,
	now: Date,
): boolean {
	return daysBetween(parseVn(l.price_updated_at), now) > STALE_PRICE_DAYS;
}

export const DUP_MAX_METERS = 60;
export const DUP_SIZE_TOLERANCE = 0.1;

export function isDuplicatePair(a: Listing, b: Listing): boolean {
	if (a.bedrooms !== b.bedrooms) return false;
	if (haversineKm(a, b) * 1000 > DUP_MAX_METERS) return false;
	const big = Math.max(a.size_m2, b.size_m2);
	return (
		big === 0 || Math.abs(a.size_m2 - b.size_m2) / big <= DUP_SIZE_TOLERANCE
	);
}

/** Gán dup_group_id + is_primary. Tin chính = price_updated_at mới nhất, rồi posted_at mới nhất, rồi id. */
export function markDuplicates(listings: Listing[]): Listing[] {
	const parent = listings.map((_, i) => i);
	const find = (start: number): number => {
		let i = start;
		while (parent[i] !== i) {
			parent[i] = parent[parent[i] ?? i] ?? i;
			i = parent[i] ?? i;
		}
		return i;
	};
	for (let i = 0; i < listings.length; i++)
		for (let j = i + 1; j < listings.length; j++) {
			const a = listings[i];
			const b = listings[j];
			if (a && b && isDuplicatePair(a, b)) parent[find(i)] = find(j);
		}

	const groups = new Map<number, Listing[]>();
	listings.forEach((l, i) => {
		const g = groups.get(find(i)) ?? [];
		g.push(l);
		groups.set(find(i), g);
	});

	const out: Listing[] = [];
	for (const members of groups.values()) {
		const sorted = [...members].sort(
			(a, b) =>
				parseVn(b.price_updated_at).getTime() -
					parseVn(a.price_updated_at).getTime() ||
				parseVn(b.posted_at).getTime() - parseVn(a.posted_at).getTime() ||
				a.id.localeCompare(b.id),
		);
		const primary = sorted[0];
		const groupId = members.length > 1 && primary ? `G-${primary.id}` : null;
		for (const l of members)
			out.push({ ...l, dup_group_id: groupId, is_primary: l === primary });
	}
	const order = new Map(listings.map((l, i) => [l.id, i]));
	return out.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

// Lọc

export type SearchCriteria = {
	areas?: string[] | null;
	budget_min?: number | null;
	budget_max?: number | null;
	bedrooms?: number | null;
	pets?: PetKind[] | null;
	size_min?: number | null;
};

export type PetFit = "ok" | "unknown" | "no";

export function petFit(
	policy: PetPolicy,
	pets: PetKind[] | null | undefined,
): PetFit {
	if (!pets || pets.length === 0) return "ok";
	if (policy === "unknown") return "unknown";
	if (policy === "all_ok") return "ok";
	const need = new Set(pets);
	if (need.has("cat") && policy !== "cat_ok") return "no";
	if (need.has("dog") && policy !== "dog_ok") return "no";
	return "ok";
}

export type SearchResult = {
	candidates: Listing[];
	/** Tin đạt mọi tiêu chí trừ thú nuôi chưa rõ: chỉ dùng để lấp chỗ (D13). */
	pet_unknown: Listing[];
	/** Mỗi tiêu chí loại bao nhiêu tin (để gợi ý nới khi kết quả rỗng). */
	excluded_by: Record<string, number>;
	count: number;
};

export function searchListings(
	all: Listing[],
	c: SearchCriteria,
): SearchResult {
	const excluded_by: Record<string, number> = {};
	const bump = (k: string) => {
		excluded_by[k] = (excluded_by[k] ?? 0) + 1;
	};
	const candidates: Listing[] = [];
	const pet_unknown: Listing[] = [];

	for (const l of all) {
		if (l.status !== "active" || l.is_primary === false) continue;
		const fails: string[] = [];
		if (c.areas?.length && !c.areas.some((a) => sameArea(a, l.area)))
			fails.push("areas");
		if (c.budget_max != null && l.price_vnd > c.budget_max)
			fails.push("budget_max");
		if (c.budget_min != null && l.price_vnd < c.budget_min)
			fails.push("budget_min");
		if (c.bedrooms != null && l.bedrooms !== c.bedrooms) fails.push("bedrooms");
		if (c.size_min != null && l.size_m2 < c.size_min) fails.push("size_min");
		const pf = petFit(l.pet_policy, c.pets);
		if (pf === "no") fails.push("pets");
		for (const f of fails) bump(f);
		if (fails.length > 0) continue;
		if (pf === "unknown") pet_unknown.push(l);
		else candidates.push(l);
	}
	return { candidates, pet_unknown, excluded_by, count: candidates.length };
}

// Xếp hạng (D11)

export const WEIGHTS = {
	price: 0.35,
	distance: 0.3,
	space: 0.2,
	fresh: 0.15,
} as const;
export const STALE_PENALTY = 0.1;
export const FRESH_WINDOW_DAYS = 60;
export const RANK_FORMULA =
	"điểm = 0.35·giá(rẻ hơn tốt hơn) + 0.30·khoảng cách(gần hơn) + 0.20·m²/triệu + 0.15·độ mới − 0.1 nếu giá cũ (chuẩn hoá min-max trong nhóm ứng viên)";

export type RankedListing = {
	listing: Listing;
	score: number;
	components: {
		price: number;
		distance: number | null;
		space: number;
		fresh: number;
	};
	stale_price: boolean;
	pet_unknown: boolean;
};

function minMax(
	values: number[],
	higherIsBetter: boolean,
): (v: number) => number {
	const lo = Math.min(...values);
	const hi = Math.max(...values);
	return (v) =>
		hi === lo
			? 1
			: higherIsBetter
				? (v - lo) / (hi - lo)
				: (hi - v) / (hi - lo);
}

export function rankListings(
	cands: Listing[],
	opts: {
		now: Date;
		distances?: Distance[] | null;
		petUnknownIds?: Set<string>;
	},
): RankedListing[] {
	if (cands.length === 0) return [];
	const dist = new Map(
		(opts.distances ?? []).map((d) => [d.listing_id, d.straight_km]),
	);
	const useDist = cands.every((l) => dist.has(l.id));
	const w = useDist ? WEIGHTS : { ...WEIGHTS, distance: 0 };
	const wSum = w.price + w.distance + w.space + w.fresh;

	const priceN = minMax(
		cands.map((l) => l.price_vnd),
		false,
	);
	const spaceN = minMax(
		cands.map((l) => l.size_m2 / Math.max(1, l.price_vnd / 1e6)),
		true,
	);
	const distN = useDist
		? minMax(
				cands.map((l) => dist.get(l.id) ?? 0),
				false,
			)
		: () => 0;
	const fresh = (l: Listing) =>
		1 -
		Math.min(
			FRESH_WINDOW_DAYS,
			Math.max(0, daysBetween(parseVn(l.posted_at), opts.now)),
		) /
			FRESH_WINDOW_DAYS;

	return cands
		.map((l) => {
			const components = {
				price: priceN(l.price_vnd),
				distance: useDist ? distN(dist.get(l.id) ?? 0) : null,
				space: spaceN(l.size_m2 / Math.max(1, l.price_vnd / 1e6)),
				fresh: fresh(l),
			};
			const stale = isStalePrice(l, opts.now);
			const raw =
				(w.price * components.price +
					w.distance * (components.distance ?? 0) +
					w.space * components.space +
					w.fresh * components.fresh) /
					wSum -
				(stale ? STALE_PENALTY : 0);
			return {
				listing: l,
				score: Math.round(raw * 1000) / 1000,
				components,
				stale_price: stale,
				pet_unknown: opts.petUnknownIds?.has(l.id) ?? false,
			};
		})
		.sort(
			(a, b) =>
				b.score - a.score ||
				a.listing.price_vnd - b.listing.price_vnd ||
				a.listing.id.localeCompare(b.listing.id),
		);
}

/** Top N; chỉ lấp bằng tin pet_unknown khi không đủ tin đạt chuẩn (D13). */
export function topN(
	result: SearchResult,
	n: number,
	opts: { now: Date; distances?: Distance[] | null },
): { top: RankedListing[]; pet_unknown_used: boolean } {
	const strict = rankListings(result.candidates, opts).slice(0, n);
	if (strict.length >= n || result.pet_unknown.length === 0)
		return { top: strict, pet_unknown_used: false };
	const pool = rankListings([...result.candidates, ...result.pet_unknown], {
		...opts,
		petUnknownIds: new Set(result.pet_unknown.map((l) => l.id)),
	});
	const fillers = pool.filter((r) => r.pet_unknown).slice(0, n - strict.length);
	return { top: [...strict, ...fillers], pet_unknown_used: fillers.length > 0 };
}

// Lịch xem, tin mới

export function slotsOn(l: Listing, date: string, now: Date): string[] {
	return l.viewing_slots
		.filter((s) => vnDate(new Date(s)) === date && new Date(s) > now)
		.sort();
}

export function nearestSlots(l: Listing, now: Date, k = 3): string[] {
	return l.viewing_slots
		.filter((s) => new Date(s) > now)
		.sort()
		.slice(0, k);
}

export function newSince(
	all: Listing[],
	seen: Set<string>,
	lastSeenAt: Date | null,
): Listing[] {
	return all.filter(
		(l) =>
			l.status === "active" &&
			l.is_primary !== false &&
			(!seen.has(l.id) ||
				(lastSeenAt !== null && parseVn(l.posted_at) > lastSeenAt)),
	);
}

export function ageDays(iso: string, now: Date): number {
	return Math.floor((now.getTime() - parseVn(iso).getTime()) / DAY_MS);
}

// Che số theo vai: tầng service gọi hàm này cho mọi lần đọc tin.

export function viewListing(l: Listing, viewer: Viewer): Listing {
	if (canSeeFullPhone(viewer, l.contact.owner_id)) return l;
	return {
		...l,
		title: maskPhonesInText(l.title),
		address_hint: maskPhonesInText(l.address_hint),
		description: maskPhonesInText(l.description),
		contact: {
			...l.contact,
			phone: l.contact.phone ? maskPhone(l.contact.phone) : "",
		},
	};
}

/** Cắt ở ranh giới từ, thêm "…" nếu bị cắt. */
export function shortText(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const i = cut.lastIndexOf(" ");
	return `${(i > max / 2 ? cut.slice(0, i) : cut).trimEnd()}…`;
}

/**
 * Nhãn nút chọn căn: tiêu đề rút gọn + giá; nếu vẫn trùng thì thêm diện tích, rồi mã tin.
 * Dữ liệu thật có nhiều tin cùng tiêu đề (vd "Căn hộ 2PN Phú Nhuận gần công viên Gia Định").
 */
export function choiceLabels(
	items: { id: string; title: string; price_vnd: number; size_m2: number }[],
): string[] {
	const levels = [
		(l: (typeof items)[number]) =>
			`${shortText(l.title, 40)} · ${formatVnd(l.price_vnd)}`,
		(l: (typeof items)[number]) =>
			`${shortText(l.title, 40)} · ${formatVnd(l.price_vnd)} · ${l.size_m2}m²`,
		(l: (typeof items)[number]) =>
			`${shortText(l.title, 32)} · ${formatVnd(l.price_vnd)} · ${l.size_m2}m² · ${l.id}`,
	];
	return items.map((l) => {
		for (const make of levels) {
			const mine = make(l);
			if (items.filter((o) => make(o) === mine).length === 1) return mine;
		}
		return levels[2]?.(l) ?? l.id;
	});
}
