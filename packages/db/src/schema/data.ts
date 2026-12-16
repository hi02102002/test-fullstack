import {
	boolean,
	doublePrecision,
	integer,
	jsonb,
	pgTable,
	real,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

export const places = pgTable("places", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
	lat: doublePrecision("lat").notNull(),
	lng: doublePrecision("lng").notNull(),
});

export const listings = pgTable("listings", {
	id: text("id").primaryKey(),
	title: text("title").notNull(),
	area: text("area").notNull(),
	addressHint: text("address_hint").notNull().default(""),
	lat: doublePrecision("lat").notNull(),
	lng: doublePrecision("lng").notNull(),
	priceVnd: integer("price_vnd").notNull(),
	priceUpdatedAt: text("price_updated_at").notNull(),
	bedrooms: integer("bedrooms").notNull(),
	sizeM2: real("size_m2").notNull(),
	petPolicy: text("pet_policy").notNull(),
	description: text("description").notNull().default(""),
	ownerId: text("owner_id").notNull(),
	ownerName: text("owner_name").notNull().default(""),
	ownerPhone: text("owner_phone").notNull().default(""),
	viewingSlots: jsonb("viewing_slots").$type<string[]>().notNull().default([]),
	postedAt: text("posted_at").notNull(),
	status: text("status").notNull(),
	dupGroupId: text("dup_group_id"),
	isPrimary: boolean("is_primary").notNull().default(true),
	injectionFlag: boolean("injection_flag").notNull().default(false),
	loadedAt: timestamp("loaded_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
