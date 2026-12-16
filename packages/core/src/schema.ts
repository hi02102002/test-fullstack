import { z } from "zod";

// Định dạng file dữ liệu theo đề. Được thêm trường, không bớt.

export const PET_POLICIES = [
	"none",
	"cat_ok",
	"dog_ok",
	"all_ok",
	"unknown",
] as const;

export const PlaceSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	aliases: z.array(z.string()).default([]),
	lat: z.number(),
	lng: z.number(),
});

export const ListingSchema = z.object({
	id: z.string().min(1),
	title: z.string(),
	area: z.string().min(1),
	address_hint: z.string().default(""),
	lat: z.number(),
	lng: z.number(),
	price_vnd: z.number().int().nonnegative(),
	price_updated_at: z.string().min(10),
	bedrooms: z.number().int().nonnegative(),
	size_m2: z.number().nonnegative(),
	pet_policy: z.enum(PET_POLICIES).catch("unknown"),
	description: z.string().default(""),
	contact: z.object({
		owner_id: z.string().min(1),
		name: z.string().default(""),
		phone: z.string().default(""),
	}),
	viewing_slots: z.array(z.string()).default([]),
	posted_at: z.string().min(10),
	status: z.string().default("active"),
});

export type Place = z.infer<typeof PlaceSchema>;
export type PetPolicy = (typeof PET_POLICIES)[number];
export type Listing = z.infer<typeof ListingSchema> & {
	dup_group_id?: string | null;
	is_primary?: boolean;
	injection_flag?: boolean;
};

export type LoadReport = {
	places: { loaded: number; skipped: { id: string | null; reason: string }[] };
	listings: {
		loaded: number;
		skipped: { id: string | null; reason: string }[];
	};
};

/** Validate từng phần tử; phần tử hỏng bị bỏ qua và báo lý do, không làm hỏng cả file. */
export function parseDataFile(input: unknown): {
	places: Place[];
	listings: Listing[];
	report: LoadReport;
} {
	const root = z
		.object({
			places: z.array(z.unknown()).default([]),
			listings: z.array(z.unknown()).default([]),
		})
		.parse(input);
	const report: LoadReport = {
		places: { loaded: 0, skipped: [] },
		listings: { loaded: 0, skipped: [] },
	};
	const idOf = (x: unknown) =>
		x &&
		typeof x === "object" &&
		"id" in x &&
		typeof (x as { id: unknown }).id === "string"
			? (x as { id: string }).id
			: null;

	const places: Place[] = [];
	for (const raw of root.places) {
		const r = PlaceSchema.safeParse(raw);
		if (r.success) places.push(r.data);
		else
			report.places.skipped.push({
				id: idOf(raw),
				reason: r.error.issues[0]?.message ?? "invalid",
			});
	}
	const listings: Listing[] = [];
	for (const raw of root.listings) {
		const r = ListingSchema.safeParse(raw);
		if (r.success) listings.push(r.data);
		else
			report.listings.skipped.push({
				id: idOf(raw),
				reason: `${r.error.issues[0]?.path.join(".") ?? ""}: ${r.error.issues[0]?.message ?? "invalid"}`,
			});
	}
	report.places.loaded = places.length;
	report.listings.loaded = listings.length;
	return { places, listings, report };
}
