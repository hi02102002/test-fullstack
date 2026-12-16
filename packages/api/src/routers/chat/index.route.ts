import {
	BRIEF_KEYS,
	type BriefKey,
	type QuickAction,
} from "@hoanghuy-test-mid/core";
import { z } from "zod";

import { publicProcedure } from "#/index";

import { chatService } from "./index.service";

const BriefKeySchema = z.enum(BRIEF_KEYS as [BriefKey, ...BriefKey[]]);

/** Hành động của nút bấm nhanh: có cấu trúc, không đi qua model. */
const QuickActionSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("set_brief"),
		key: BriefKeySchema,
		value: z.unknown(),
	}),
	z.object({
		type: z.literal("relax"),
		key: BriefKeySchema,
		value: z.unknown(),
	}),
	z.object({
		type: z.literal("resolve_conflict"),
		choice: z.enum(["current", "proposed"]),
	}),
	z.object({
		type: z.literal("choose_slot"),
		slot: z.string().min(10).max(40),
	}),
	z.object({
		type: z.literal("select_listing"),
		listing_id: z.string().min(1).max(64),
	}),
	z.object({
		type: z.literal("set_intent"),
		intent: z.string().min(1).max(40),
	}),
]);

export const chatRouter = {
	send: publicProcedure
		.input(z.object({ text: z.string().min(1).max(1000) }))
		.handler(({ context, input }) => chatService.send(context.db, input.text)),
	action: publicProcedure
		.input(
			z.object({
				action: QuickActionSchema,
				label: z.string().max(200).default(""),
			}),
		)
		.handler(({ context, input }) =>
			chatService.action(context.db, input.action as QuickAction, input.label),
		),
	history: publicProcedure.handler(({ context }) =>
		chatService.history(context.db),
	),
};
