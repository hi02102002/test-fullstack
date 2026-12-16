import {
	createListingService,
	currentSession,
	type Database,
} from "@hoanghuy-test-mid/db";

// Tin đăng theo vai đang dùng. Che số điện thoại ở tầng ListingService (packages/db).

export const listingsService = {
	async all(db: Database) {
		const session = await currentSession(db);
		return createListingService(db).all(session.viewer);
	},
	/** "Tin của tôi" cho vai owner: chỉ ở đây owner mới thấy số đầy đủ của chính tin mình. */
	async mine(db: Database) {
		const session = await currentSession(db);
		return createListingService(db).mine(session.viewer);
	},
};
