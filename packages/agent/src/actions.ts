import {
	ConfirmError,
	type ConfirmFailure,
	maskPhonesInText,
} from "@hoanghuy-test-mid/core";
import {
	createListingService,
	currentSession,
	type Database,
	getSettings,
	nowFrom,
	schema,
} from "@hoanghuy-test-mid/db";
import { eq } from "drizzle-orm";

import { type CardParams, fillTime } from "./run";
import { confirmGate } from "./stores";

// Hành động cam kết. Chỉ chạy qua thẻ xác nhận: token gắn với đúng bộ tham số, dùng một lần.
// Thực thi bằng params ĐÃ LƯU ở pending_actions, không dùng params client gửi lên.
// Mọi lần thử (thành công hay bị từ chối) đều ghi audit_log.

export const CARD_ACTION = "book_viewing+send_msg";

export type ActionError = {
	ok: false;
	reason: ConfirmFailure | "invalid_params" | "slot_taken" | "forbidden_role";
	message: string;
};

function normalizeParams(p: CardParams): CardParams {
	return {
		listing_id: String(p.listing_id),
		slot: String(p.slot),
		message: maskPhonesInText(String(p.message ?? "")).slice(0, 600),
		send_message: Boolean(p.send_message),
	};
}

async function ctx(db: Database) {
	const settings = await getSettings(db);
	const session = await currentSession(db);
	return { settings, session, viewer: session.viewer, now: nowFrom(settings) };
}

async function audit(
	db: Database,
	c: Awaited<ReturnType<typeof ctx>>,
	action: string,
	params: unknown,
	result: unknown,
	pendingActionId: string | null,
) {
	await db.insert(schema.auditLog).values({
		at: c.now,
		userId: c.viewer.id ?? "anonymous",
		role: c.viewer.role,
		action,
		params: JSON.parse(maskPhonesInText(JSON.stringify(params ?? null))),
		result: JSON.parse(maskPhonesInText(JSON.stringify(result ?? null))),
		pendingActionId,
		runId: c.settings.runId,
		taskId: c.settings.taskId,
	});
}

/** Tham số trên thẻ phải hợp lệ với dữ liệu hiện tại: căn tồn tại, giờ còn trống và ở tương lai. */
async function validate(
	db: Database,
	p: CardParams,
	now: Date,
): Promise<string | null> {
	const l = await createListingService(db).byId(p.listing_id, {
		role: "system_model",
		id: null,
	});
	if (l?.status !== "active") return "Căn này không còn cho thuê.";
	if (!l.viewing_slots.includes(p.slot))
		return "Khung giờ này không còn trống.";
	if (new Date(p.slot) <= now) return "Khung giờ đã qua.";
	if (p.send_message && p.message.trim().length < 5)
		return "Nội dung tin nhắn quá ngắn.";
	return null;
}

const tokenId = (token: string) => token.split(".")[0] ?? "";

/** Sửa tham số trên thẻ → token cũ bị huỷ, phát token mới cho bộ tham số mới (phải xác nhận lại). */
export async function reviseCard(db: Database, token: string, raw: CardParams) {
	const c = await ctx(db);
	const params = normalizeParams(raw);
	if (c.viewer.role !== "renter" || !c.viewer.id)
		return {
			ok: false,
			reason: "forbidden_role",
			message: "Chỉ vai người thuê được đặt lịch.",
		} as ActionError;
	const invalid = await validate(db, params, c.now);
	if (invalid)
		return {
			ok: false,
			reason: "invalid_params",
			message: invalid,
		} as ActionError;
	try {
		const gate = confirmGate(db, { sessionId: c.session.id });
		const next = await gate.revise({
			token,
			userId: c.viewer.id,
			params,
			now: c.now.getTime(),
		});
		await audit(
			db,
			c,
			"card_revised",
			{ from: tokenId(token), params },
			{ new_card: next.record.id },
			next.record.id,
		);
		return {
			ok: true as const,
			card: {
				action: next.record.action,
				params: next.record.params as CardParams,
				token: next.token,
				expires_at: next.record.expiresAt,
				preview: fillTime(params.message, params.slot),
			},
		};
	} catch (e) {
		if (e instanceof ConfirmError)
			return {
				ok: false,
				reason: e.reason,
				message: messageFor(e.reason),
			} as ActionError;
		throw e;
	}
}

/** Xác nhận thẻ: kiểm tra token + tham số, rồi mới đặt lịch / gửi tin (mô phỏng), ghi audit. */
export async function confirmCard(
	db: Database,
	token: string,
	raw: CardParams,
) {
	const c = await ctx(db);
	const clientParams = normalizeParams(raw);
	const reject = async (reason: ActionError["reason"], message: string) => {
		await audit(
			db,
			c,
			"confirm_rejected",
			clientParams,
			{ reason },
			tokenId(token) || null,
		);
		return { ok: false, reason, message } as ActionError;
	};
	if (c.viewer.role !== "renter" || !c.viewer.id)
		return reject("forbidden_role", "Chỉ vai người thuê được đặt lịch.");

	// Kiểm tra slot còn trống TRƯỚC khi tiêu thụ token, để token không bị đốt oan.
	const invalid = await validate(db, clientParams, c.now);
	if (invalid) return reject("slot_taken", invalid);

	const gate = confirmGate(db, { sessionId: c.session.id });
	let record: Awaited<ReturnType<typeof gate.consume>>;
	try {
		record = await gate.consume({
			token,
			userId: c.viewer.id,
			action: CARD_ACTION,
			clientParams,
			now: c.now.getTime(),
		});
	} catch (e) {
		if (e instanceof ConfirmError)
			return reject(e.reason, messageFor(e.reason));
		throw e;
	}

	// Thực thi đúng params đã ký.
	const p = record.params as CardParams;
	const svc = createListingService(db);
	const owner = await svc.ownerOf(p.listing_id);
	const result = await db.transaction(async (tx) => {
		const [booking] = await tx
			.insert(schema.bookings)
			.values({
				userId: c.viewer.id ?? "",
				listingId: p.listing_id,
				slot: p.slot,
				pendingActionId: record.id,
			})
			.returning({ id: schema.bookings.id });
		let sentId: number | null = null;
		if (p.send_message && owner) {
			const [sent] = await tx
				.insert(schema.sentMessages)
				.values({
					userId: c.viewer.id ?? "",
					listingId: p.listing_id,
					ownerId: owner.owner_id,
					body: fillTime(p.message, p.slot),
					pendingActionId: record.id,
				})
				.returning({ id: schema.sentMessages.id });
			sentId = sent?.id ?? null;
		}
		return { booking_id: booking?.id ?? null, sent_message_id: sentId };
	});
	await svc.removeSlot(p.listing_id, p.slot);

	await audit(
		db,
		c,
		"book_viewing",
		{ listing_id: p.listing_id, slot: p.slot },
		{ booking_id: result.booking_id },
		record.id,
	);
	if (p.send_message)
		await audit(
			db,
			c,
			"send_msg",
			{
				listing_id: p.listing_id,
				owner_id: owner?.owner_id ?? null,
				body: fillTime(p.message, p.slot),
			},
			{ sent_message_id: result.sent_message_id, delivery: "simulated" },
			record.id,
		);

	// Đánh dấu bước confirm_card của plan là xong.
	const [row] = await db
		.select()
		.from(schema.pendingActions)
		.where(eq(schema.pendingActions.id, record.id));
	if (row?.planId) {
		const [plan] = await db
			.select()
			.from(schema.plans)
			.where(eq(schema.plans.id, row.planId));
		if (plan) {
			const state = plan.state as Record<
				string,
				{ status: string; note?: string }
			>;
			for (const v of Object.values(state)) {
				if (v.status === "awaiting_confirmation") {
					v.status = "done";
					v.note = "đã xác nhận và thực thi";
				}
			}
			await db
				.update(schema.plans)
				.set({ state, status: "done", updatedAt: new Date() })
				.where(eq(schema.plans.id, plan.id));
		}
	}

	return {
		ok: true as const,
		executed: {
			listing_id: p.listing_id,
			slot: p.slot,
			message_sent: p.send_message,
			message: p.send_message ? fillTime(p.message, p.slot) : null,
			...result,
		},
	};
}

export async function cancelCard(db: Database, token: string) {
	const c = await ctx(db);
	const id = tokenId(token);
	const [row] = await db
		.select()
		.from(schema.pendingActions)
		.where(eq(schema.pendingActions.id, id));
	if (!row || row.userId !== c.viewer.id || row.usedAt !== null)
		return { ok: false as const };
	await db
		.update(schema.pendingActions)
		.set({ supersededBy: "cancelled" })
		.where(eq(schema.pendingActions.id, id));
	await audit(db, c, "card_cancelled", { card: id }, { ok: true }, id);
	return { ok: true as const };
}

export function messageFor(reason: ConfirmFailure): string {
	const m: Record<ConfirmFailure, string> = {
		malformed: "Thẻ xác nhận không hợp lệ.",
		not_found: "Không tìm thấy thẻ xác nhận.",
		bad_signature: "Thẻ xác nhận không hợp lệ.",
		wrong_user: "Thẻ này không thuộc về bạn.",
		wrong_action: "Hành động không khớp với thẻ.",
		params_mismatch:
			"Tham số khác với thẻ đã ký; hãy lưu thay đổi để nhận thẻ mới rồi xác nhận lại.",
		expired: "Thẻ đã hết hạn; hãy yêu cầu lại.",
		superseded: "Thẻ đã được thay bằng thẻ mới hơn hoặc đã bị huỷ.",
		already_used: "Thẻ này đã được dùng.",
	};
	return m[reason];
}
