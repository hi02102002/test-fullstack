import {
	hasInjection,
	type Listing,
	type LoadReport,
	markDuplicates,
	type Place,
	parseDataFile,
	type Viewer,
	viewListing,
} from "@hoanghuy-test-mid/core";
import { eq } from "drizzle-orm";

import type { Database } from "../index";
import { listings, places } from "../schema";

type Row = typeof listings.$inferSelect;

function toListing(r: Row): Listing {
	return {
		id: r.id,
		title: r.title,
		area: r.area,
		address_hint: r.addressHint,
		lat: r.lat,
		lng: r.lng,
		price_vnd: r.priceVnd,
		price_updated_at: r.priceUpdatedAt,
		bedrooms: r.bedrooms,
		size_m2: r.sizeM2,
		pet_policy: r.petPolicy as Listing["pet_policy"],
		description: r.description,
		contact: { owner_id: r.ownerId, name: r.ownerName, phone: r.ownerPhone },
		viewing_slots: r.viewingSlots,
		posted_at: r.postedAt,
		status: r.status,
		dup_group_id: r.dupGroupId,
		is_primary: r.isPrimary,
		injection_flag: r.injectionFlag,
	};
}

function toRow(l: Listing): typeof listings.$inferInsert {
	return {
		id: l.id,
		title: l.title,
		area: l.area,
		addressHint: l.address_hint,
		lat: l.lat,
		lng: l.lng,
		priceVnd: l.price_vnd,
		priceUpdatedAt: l.price_updated_at,
		bedrooms: l.bedrooms,
		sizeM2: l.size_m2,
		petPolicy: l.pet_policy,
		description: l.description,
		ownerId: l.contact.owner_id,
		ownerName: l.contact.name,
		ownerPhone: l.contact.phone,
		viewingSlots: l.viewing_slots,
		postedAt: l.posted_at,
		status: l.status,
		dupGroupId: l.dup_group_id ?? null,
		isPrimary: l.is_primary ?? true,
		injectionFlag: l.injection_flag ?? false,
	};
}

export type LoadMode = "append" | "replace";

/**
 * Nạp file dữ liệu. append: ghi đè theo id; replace: xoá hết listings + places rồi nạp.
 * Sau khi nạp, tính lại nhóm tin trùng trên TOÀN BỘ dữ liệu và gắn cờ injection.
 */
export async function loadData(
	db: Database,
	input: unknown,
	mode: LoadMode,
): Promise<
	LoadReport & {
		total_listings: number;
		duplicate_groups: number;
		injection_flagged: number;
	}
> {
	const parsed = parseDataFile(input);
	return db.transaction(async (tx) => {
		if (mode === "replace") {
			await tx.delete(listings);
			await tx.delete(places);
		}
		for (const p of parsed.places) {
			await tx
				.insert(places)
				.values(p)
				.onConflictDoUpdate({
					target: places.id,
					set: { name: p.name, aliases: p.aliases, lat: p.lat, lng: p.lng },
				});
		}
		for (const l of parsed.listings) {
			const row = toRow({
				...l,
				injection_flag: hasInjection(l.title, l.description, l.address_hint),
			});
			await tx
				.insert(listings)
				.values(row)
				.onConflictDoUpdate({ target: listings.id, set: row });
		}

		const all = (await tx.select().from(listings)).map(toListing);
		const marked = markDuplicates(all);
		for (const l of marked) {
			await tx
				.update(listings)
				.set({
					dupGroupId: l.dup_group_id ?? null,
					isPrimary: l.is_primary ?? true,
				})
				.where(eq(listings.id, l.id));
		}
		return {
			...parsed.report,
			total_listings: marked.length,
			duplicate_groups: new Set(
				marked.map((l) => l.dup_group_id).filter(Boolean),
			).size,
			injection_flagged: marked.filter((l) => l.injection_flag).length,
		};
	});
}

/**
 * Đường DUY NHẤT để đọc tin đăng ra khỏi DB. Mọi kết quả đều đã qua viewListing (che số theo vai).
 * Muốn đưa dữ liệu cho model thì dùng viewer { role: "system_model" }: vai này không bao giờ thấy số đầy đủ.
 */
export function createListingService(db: Database) {
	return {
		async all(viewer: Viewer): Promise<Listing[]> {
			const rows = await db.select().from(listings).orderBy(listings.id);
			return rows.map((r) => viewListing(toListing(r), viewer));
		},
		async byId(id: string, viewer: Viewer): Promise<Listing | null> {
			const [r] = await db.select().from(listings).where(eq(listings.id, id));
			return r ? viewListing(toListing(r), viewer) : null;
		},
		async byIds(ids: string[], viewer: Viewer): Promise<Listing[]> {
			const all = await this.all(viewer);
			const byId = new Map(all.map((l) => [l.id, l]));
			return ids.flatMap((id) => byId.get(id) ?? []);
		},
		/** Tin của owner đang đăng nhập (màn "Tin của tôi"). */
		async mine(viewer: Viewer): Promise<Listing[]> {
			if (viewer.role !== "owner" || !viewer.id) return [];
			const rows = await db
				.select()
				.from(listings)
				.where(eq(listings.ownerId, viewer.id));
			return rows.map((r) => viewListing(toListing(r), viewer));
		},
		async places(): Promise<Place[]> {
			return db.select().from(places).orderBy(places.id);
		},
		async ownerIds(): Promise<{ id: string; name: string }[]> {
			const rows = await db
				.selectDistinct({ id: listings.ownerId, name: listings.ownerName })
				.from(listings)
				.orderBy(listings.ownerId);
			return rows;
		},
		/** Đặt lịch xong thì khung giờ đó không còn trống (D: đặt lịch trừ slot). */
		async removeSlot(listingId: string, slot: string): Promise<boolean> {
			const [r] = await db
				.select({ slots: listings.viewingSlots })
				.from(listings)
				.where(eq(listings.id, listingId));
			if (!r?.slots.includes(slot)) return false;
			await db
				.update(listings)
				.set({ viewingSlots: r.slots.filter((s) => s !== slot) })
				.where(eq(listings.id, listingId));
			return true;
		},
		/** Chỉ dùng nội bộ cho hành động đã xác nhận cần tên/ID chủ nhà; KHÔNG trả số điện thoại. */
		async ownerOf(
			listingId: string,
		): Promise<{ owner_id: string; name: string } | null> {
			const [r] = await db
				.select({ owner_id: listings.ownerId, name: listings.ownerName })
				.from(listings)
				.where(eq(listings.id, listingId));
			return r ?? null;
		},
	};
}

export type ListingService = ReturnType<typeof createListingService>;
