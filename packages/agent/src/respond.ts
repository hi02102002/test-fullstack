import {
	type AmbiguityInput,
	BRIEF_KEYS,
	type BriefKey,
	type Criterion,
	choiceLabels,
	detectAmbiguities,
	formatBriefValue,
	formatVnDateTime,
	formatVnd,
	isStalePrice,
	type Listing,
	pickQuestion,
	type Question,
	requiredMissing,
	searchListings,
} from "@hoanghuy-test-mid/core";

import type { CompareRow, ConfirmCard, RunCtx } from "./run";
import { criteria, fillTime } from "./run";

// Ghép câu trả lời bằng template (không gọi model): kết quả + giả định + tối đa MỘT câu hỏi.

export type ListingCard = {
	id: string;
	rank: number | null;
	title: string;
	area: string;
	address_hint: string;
	price_vnd: number;
	price_label: string;
	bedrooms: number;
	size_m2: number;
	pet_policy: string;
	stale_price: boolean;
	injection_flag: boolean;
	pet_unknown: boolean;
	score: number | null;
	straight_km: number | null;
	road_km_est: number | null;
	owner_name: string;
	phone: string;
	description: string;
	viewing_slots: string[];
	duplicates: number;
};

export type TurnReply = {
	text: string;
	listings: ListingCard[];
	comparison: {
		rows: CompareRow[];
		place: string | null;
		formula: string;
	} | null;
	card: (ConfirmCard & { preview: string }) | null;
	question: Question | null;
	assumptions: string[];
	notes: string[];
};

const LABEL: Record<BriefKey, string> = {
	areas: "khu vực",
	budget_min: "từ",
	budget_max: "tối đa",
	bedrooms: "phòng ngủ",
	pets: "nuôi",
	size_min: "diện tích từ",
	anchor_place: "gần",
	move_in_date: "dọn vào",
	viewing_date: "ngày xem",
	viewing_time: "giờ xem",
};

/** Nhu cầu viết thành câu: "căn 2 phòng ngủ ở Bình Thạnh, tối đa 12 triệu, nuôi được mèo". */
function briefSentence(rc: RunCtx): string {
	const b = rc.brief;
	const head = b.bedrooms.value ? `căn ${b.bedrooms.value} phòng ngủ` : "căn";
	const parts = [
		head + (b.areas.value?.length ? ` ở ${b.areas.value.join(" hoặc ")}` : ""),
	];
	if (b.budget_min.value && b.budget_max.value)
		parts.push(
			`từ ${formatVnd(b.budget_min.value)} tới ${formatVnd(b.budget_max.value)}`,
		);
	else if (b.budget_max.value)
		parts.push(`tối đa ${formatVnd(b.budget_max.value)}`);
	if (b.pets.value?.length)
		parts.push(`nuôi được ${formatBriefValue("pets", b.pets.value)}`);
	if (b.size_min.value) parts.push(`từ ${b.size_min.value} m²`);
	const anchor = b.anchor_place.value
		? rc.places.find((p) => p.id === b.anchor_place.value)?.name
		: null;
	if (anchor) parts.push(`gần ${anchor}`);
	return parts.join(", ");
}

function briefLine(rc: RunCtx): string {
	const parts: string[] = [];
	for (const k of [
		"areas",
		"budget_min",
		"budget_max",
		"bedrooms",
		"pets",
		"size_min",
	] as BriefKey[]) {
		const c = rc.brief[k] as Criterion<unknown>;
		if (c.value === null) continue;
		const mark =
			c.status === "inferred"
				? " (suy ra)"
				: c.status === "stale"
					? " (đã lâu)"
					: "";
		// formatBriefValue đã có đơn vị cho số phòng ngủ ("2 phòng ngủ") nên không lặp nhãn.
		const label = k === "bedrooms" ? "" : `${LABEL[k]} `;
		parts.push(`${label}${formatBriefValue(k, c.value)}${mark}`);
	}
	return parts.join(" · ");
}

function card(rc: RunCtx, l: Listing, rank: number | null): ListingCard {
	const r = rc.out.rank?.top.find((x) => x.listing.id === l.id);
	const d = rc.out.distance?.distances.find((x) => x.listing_id === l.id);
	return {
		id: l.id,
		rank,
		title: l.title,
		area: l.area,
		address_hint: l.address_hint,
		price_vnd: l.price_vnd,
		price_label: formatVnd(l.price_vnd),
		bedrooms: l.bedrooms,
		size_m2: l.size_m2,
		pet_policy: l.pet_policy,
		stale_price: isStalePrice(l, rc.now),
		injection_flag: l.injection_flag ?? false,
		pet_unknown: r?.pet_unknown ?? false,
		score: r?.score ?? null,
		straight_km: d?.straight_km ?? null,
		road_km_est: d?.road_km_est ?? null,
		owner_name: l.contact.name,
		phone: l.contact.phone,
		description: l.description,
		viewing_slots: l.viewing_slots.filter((s) => new Date(s) > rc.now),
		duplicates: l.dup_group_id
			? rc.listings.filter((x) => x.dup_group_id === l.dup_group_id).length - 1
			: 0,
	};
}

function assumptionsOf(rc: RunCtx): string[] {
	const a = [...rc.nlu.assumptions];
	for (const k of BRIEF_KEYS) {
		const c = rc.brief[k] as Criterion<unknown>;
		if (c.value === null) continue;
		if (c.status === "inferred")
			a.push(
				`${LABEL[k]}: ${formatBriefValue(k, c.value)} là mình suy ra, sửa được trong Search Brief`,
			);
		if (c.status === "stale")
			a.push(
				`${LABEL[k]}: ${formatBriefValue(k, c.value)} đã lâu chưa xác nhận lại, mình vẫn dùng tạm`,
			);
	}
	if (rc.out.rank?.pet_unknown_used)
		a.push(
			"Không đủ căn chắc chắn cho nuôi thú; có thêm căn chưa rõ chính sách thú nuôi (đã soạn câu hỏi cho chủ nhà).",
		);
	if (rc.out.distance?.place)
		a.push(
			`Quãng đường tới ${rc.out.distance.place.name} là ước tính từ toạ độ (đường chim bay; đường đi ≈ ×1.3), không dùng bản đồ.`,
		);
	if (
		rc.out.slots?.chosen &&
		rc.out.card?.card?.inferred_fields.includes("slot")
	)
		a.push(
			`Giờ xem ${formatVnDateTime(rc.out.slots.chosen)} là khung duy nhất còn trống; sửa được trên thẻ.`,
		);
	return [...new Set(a)];
}

function question(rc: RunCtx): Question | null {
	const active = rc.listings.filter((l) => l.status === "active");
	const s = rc.out.slots;
	const sel = s ? rc.listings.find((l) => l.id === s.listing_id) : null;
	const input: AmbiguityInput = {
		brief: rc.brief,
		data: {
			areas: [...new Set(active.map((l) => l.area))],
			prices: active.map((l) => l.price_vnd),
		},
		intent:
			rc.nlu.source === "model" ? { confidence: rc.nlu.confidence } : null,
		refs:
			rc.out.select &&
			!rc.out.select.listing_id &&
			rc.out.select.candidates.length
				? [
						{
							raw: rc.nlu.refs[0] ?? "căn đó",
							candidates: withChoiceLabels(
								rc.out.select.candidates,
								new Map(rc.listings.map((l) => [l.id, l])),
							),
						},
					]
				: [],
		vague: rc.nlu.vague,
		commit:
			rc.out.slots && rc.plan.subtasks.some((t) => t.step === "confirm_card")
				? {
						listing: sel ? { id: sel.id, title: sel.title } : null,
						date: s?.date ?? null,
						// Đã chọn được khung giờ thì không hỏi lại giờ.
						slots: s && !s.chosen ? s.slots : [],
					}
				: null,
	};
	// Sau câu chào đã nhớ đủ nhu cầu: đưa vài lối đi tiếp bằng nút bấm (không đi qua model).
	if (
		rc.nlu.intent === "smalltalk" &&
		rc.nlu.source === "fastpath" &&
		!rc.nlu.unknownAreas.length &&
		!rc.brief.pending_conflict &&
		requiredMissing(rc.brief).length === 0
	) {
		return {
			type: "unclear_intent",
			question: "Bạn muốn mình làm gì tiếp?",
			quick_replies: [
				{
					label: "Xem lại 3 căn tốt nhất",
					action: { type: "set_intent", intent: "search" },
				},
				{
					label: "So sánh các căn",
					action: { type: "set_intent", intent: "compare" },
				},
				{
					label: "Đặt lịch xem căn tốt nhất",
					action: { type: "set_intent", intent: "book" },
				},
			],
		};
	}
	// Khu vực chưa có tin: hỏi chọn khu vực đang có tin (lựa chọn lấy từ dữ liệu thật). Mâu thuẫn vẫn hỏi trước.
	if (rc.nlu.unknownAreas.length && !rc.brief.pending_conflict) {
		const areas = [...new Set(active.map((l) => l.area))];
		return {
			type: "missing_required",
			key: "areas",
			question: `Chưa có tin ở ${rc.nlu.unknownAreas.join(", ")}. Bạn muốn tìm ở khu vực nào đang có tin?`,
			quick_replies: areas.slice(0, 6).map((a) => ({
				label: `${a} (${active.filter((l) => l.area === a).length} tin)`,
				action: {
					type: "set_brief" as const,
					key: "areas" as const,
					value: [a],
				},
			})),
		};
	}
	// Ngày user chọn đã hết lịch: hỏi trước khi tạo thẻ, nêu rõ và đưa khung giờ thật + căn khác còn lịch đúng ngày.
	if (s?.fallback && s.needs_time_choice && sel) {
		const day = s.date ? s.date.split("-").reverse().join("/") : "đã chọn";
		const alternatives = (rc.out.rank?.top ?? [])
			.map((x) => x.listing)
			.filter(
				(l) =>
					l.id !== sel.id &&
					s.date &&
					l.viewing_slots.some(
						(v) => v.startsWith(s.date ?? "") && new Date(v) > rc.now,
					),
			)
			.slice(0, 2);
		return {
			type: "missing_commit_param",
			key: "slot",
			question: `Căn "${sel.title}" không còn lịch xem ngày ${day}. Bạn muốn xem căn này vào khung khác, hay chuyển sang căn khác còn lịch ngày ${day}?`,
			quick_replies: [
				...s.slots.slice(0, 3).map((slot) => ({
					label: formatVnDateTime(slot),
					action: { type: "choose_slot" as const, slot },
				})),
				...alternatives.map((l, i) => ({
					label: `Đổi sang: ${choiceLabels(alternatives)[i] ?? l.title}`,
					action: { type: "select_listing" as const, listing_id: l.id },
				})),
			],
		};
	}
	const list = detectAmbiguities(input);
	// Chỉ hỏi thiếu tiêu chí bắt buộc khi đang tìm kiếm (không hỏi lại điều đã rõ).
	const searching = rc.plan.subtasks.some(
		(t) => t.step === "search" || t.step === "new_since_last",
	);
	const filtered = list.filter(
		(x) =>
			x.type !== "missing_required" ||
			searching ||
			rc.nlu.intent === "smalltalk",
	);
	// Không còn kết quả: hỏi nới tiêu chí loại nhiều tin nhất.
	if (rc.replan === "no_results" && rc.out.search) {
		const [key] =
			Object.entries(rc.out.search.excluded_by).sort(
				(a, b) => b[1] - a[1],
			)[0] ?? [];
		if (key === "budget_max" && rc.brief.budget_max.value) {
			const v = rc.brief.budget_max.value;
			return {
				type: "missing_required",
				key,
				question: `Không có căn nào trong ngân sách ${formatVnd(v)}. Bạn có muốn nới ngân sách không?`,
				// Mức gợi ý lấy từ dữ liệu thật: giá các căn khớp mọi tiêu chí khác (rẻ nhất, trung vị).
				quick_replies: budgetSteps(
					searchListings(active, { ...criteria(rc.brief), budget_max: null })
						.candidates.map((l) => l.price_vnd)
						.sort((a, b) => a - b),
					v,
				).map((value) => ({
					label: `Tối đa ${formatVnd(value)}`,
					action: { type: "relax", key: "budget_max", value },
				})),
			};
		}
		if (key === "areas") {
			const areas = [...new Set(active.map((l) => l.area))].slice(0, 4);
			return {
				type: "missing_required",
				key,
				question:
					"Khu vực đang chọn chưa có căn phù hợp. Bạn muốn mở rộng sang khu nào?",
				quick_replies: areas.map((a) => ({
					label: a,
					action: {
						type: "relax",
						key: "areas",
						value: [...(rc.brief.areas.value ?? []), a],
					},
				})),
			};
		}
		if (key) {
			return {
				type: "missing_required",
				key,
				question: `Không có căn nào khớp đủ tiêu chí; "${LABEL[key as BriefKey] ?? key}" đang loại nhiều tin nhất. Bỏ tiêu chí này nhé?`,
				quick_replies: [
					{
						label: `Bỏ tiêu chí ${LABEL[key as BriefKey] ?? key}`,
						action: { type: "relax", key: key as BriefKey, value: null },
					},
				],
			};
		}
	}
	return pickQuestion(filtered);
}

export function compose(rc: RunCtx): TurnReply {
	const lines: string[] = [...rc.nlu.notices];
	const map = new Map(rc.listings.map((l) => [l.id, l]));
	if (rc.nlu.unknownAreas.length) {
		const kept = rc.brief.areas.value?.length
			? `; mình vẫn giữ khu vực ${rc.brief.areas.value.join(", ")}`
			: "";
		lines.push(
			`Hiện chưa có tin đăng nào ở ${rc.nlu.unknownAreas.join(", ")}${kept}.`,
		);
	}
	const cards: ListingCard[] = [];
	const st = rc.state;
	const plan = rc.plan.subtasks;
	const ran = (step: string) =>
		plan.some(
			(t) =>
				t.step === step &&
				st[t.id]?.status !== "skipped" &&
				st[t.id]?.status !== "pending",
		);

	const c = rc.out.brief?.brief.pending_conflict ?? rc.brief.pending_conflict;
	if (c)
		lines.push(
			`Mình vẫn dùng ${formatBriefValue(c.key, c.current)} như bạn đã chốt cho tới khi bạn chọn lại.`,
		);

	const s = rc.out.search;
	if (s && (ran("search") || ran("new_since_last"))) {
		const crit = briefLine(rc);
		if (s.source === "new") {
			const fillers = rc.out.rank?.top.filter((x) => x.pet_unknown).length ?? 0;
			const greet =
				rc.nlu.intent === "smalltalk" && rc.nlu.source === "fastpath"
					? `Chào bạn! Mình vẫn nhớ bạn đang tìm ${briefSentence(rc)}. `
					: "";
			lines.push(
				s.count === 0
					? `${greet}Từ lần xem trước tới giờ chưa có căn mới nào khớp nhu cầu${greet ? "" : ` (${crit || "chưa có tiêu chí"})`}.`
					: `${greet}${greet ? "Từ lần trước có" : "Có"} ${s.count} căn mới khớp nhu cầu${greet ? "" : ` (${crit})`}${fillers ? `, thêm ${fillers} căn chưa rõ có cho nuôi thú không` : ""}:`,
			);
		} else if (rc.replan === "no_results") {
			lines.push(`Không có căn nào khớp đủ tiêu chí (${crit}).`);
		} else {
			const extra = s.pet_unknown.length
				? `, thêm ${s.pet_unknown.length} căn chưa rõ chính sách thú nuôi`
				: "";
			const kw = rc.nlu.keywords.length
				? ` · gần "${rc.nlu.keywords.join(", ")}"`
				: "";
			lines.push(
				`Tìm theo: ${crit || "(chưa có tiêu chí)"}${kw}. Có ${s.count} căn phù hợp${extra}.`,
			);
		}
	}

	const r = rc.out.rank;
	if (r?.top.length) {
		if (s?.source !== "new") lines.push(`${r.top.length} căn tốt nhất:`);
		r.top.forEach((x, i) => {
			const l = x.listing;
			const d = rc.out.distance?.distances.find((y) => y.listing_id === l.id);
			const flags = [
				x.stale_price ? "⚠ giá có thể đã cũ" : "",
				x.pet_unknown ? "⚠ chưa rõ cho nuôi thú" : "",
				l.injection_flag ? "⚠ mô tả có nội dung lạ (đã bỏ qua)" : "",
			].filter(Boolean);
			lines.push(
				`${i + 1}. ${l.title} — ${formatVnd(l.price_vnd)} · ${l.size_m2}m² · ${l.area}${d ? ` · ≈${d.straight_km} km tới ${rc.out.distance?.place?.name}` : ""}${flags.length ? ` (${flags.join("; ")})` : ""}`,
			);
			cards.push(card(rc, l, i + 1));
		});
	}

	if (rc.out.distance?.unknown)
		lines.push(
			`Chưa có dữ liệu vị trí cho "${rc.out.distance.unknown}", nên mình không tính quãng đường (không đoán).`,
		);
	else if (rc.nlu.unknownPlaces.length && !rc.out.distance)
		lines.push(`Chưa có dữ liệu vị trí cho "${rc.nlu.unknownPlaces[0]}".`);

	const sel = rc.out.select?.listing_id
		? map.get(rc.out.select.listing_id)
		: null;
	if (
		rc.out.select &&
		!rc.out.select.listing_id &&
		rc.out.select.candidates.length === 0
	)
		lines.push(
			"Mình chưa hiển thị danh sách nào nên chưa biết bạn chọn căn nào. Cho mình biết khu vực và ngân sách để tìm trước nhé.",
		);
	if (sel && !r?.top.length) {
		lines.push(
			`Bạn chọn: ${sel.title} — ${formatVnd(sel.price_vnd)} · ${sel.area}.`,
		);
		cards.push(card(rc, sel, null));
	} else if (sel && rc.nlu.ordinal !== null) {
		// Vừa tìm lại vừa chọn theo thứ tự trong cùng lượt: nói rõ căn nào được chọn.
		const n = r?.top.findIndex((x) => x.listing.id === sel.id) ?? -1;
		lines.push(
			`Bạn chọn${n >= 0 ? ` căn #${n + 1}` : ""}: ${sel.title} — ${formatVnd(sel.price_vnd)} · ${sel.area}.`,
		);
	}

	const sl = rc.out.slots;
	if (sl) {
		const l = map.get(sl.listing_id);
		if (sl.slots.length && l) {
			// Chỉ rút gọn thành giờ khi mọi khung đều đúng ngày đã chọn; fallback có thể sang ngày khác.
			const sameDay = sl.date !== null && !sl.fallback;
			const label = (x: string) =>
				sameDay ? formatVnDateTime(x).slice(-5) : formatVnDateTime(x);
			lines.push(
				`Lịch xem còn trống của "${l.title}"${sameDay && sl.date ? ` ngày ${sl.date.split("-").reverse().join("/")}` : ""}: ${sl.slots.map(label).join(", ")}.`,
			);
		}
	}

	const cardOut = rc.out.card?.card ?? null;
	if (rc.out.draft && !cardOut)
		lines.push(
			"Mình đã soạn sẵn tin nhắn cho chủ nhà; chọn giờ xong mình sẽ đưa lên thẻ để bạn xác nhận.",
		);
	if (cardOut)
		lines.push(
			`Mình đã chuẩn bị thẻ xác nhận đặt lịch${cardOut.params.send_message ? " và tin nhắn cho chủ nhà" : cardOut.params.message ? ', tin nhắn cho chủ nhà đã soạn sẵn trên thẻ (bật "Gửi tin nhắn" nếu muốn gửi kèm)' : ""}. Chưa có gì được gửi đi: bạn kiểm tra, sửa nếu cần rồi bấm Xác nhận.`,
		);
	if (rc.out.card?.blocked) lines.push(rc.out.card.blocked);

	// Ngày dọn vào không lọc được (tin chưa có ngày trống): nói rõ đã ghi và dùng vào đâu.
	const moveIn = rc.nlu.patches.find((x) => x.key === "move_in_date");
	if (moveIn && typeof moveIn.value === "string")
		lines.push(
			`Đã ghi ngày dọn vào ${moveIn.value.split("-").reverse().join("/")}. Tin đăng chưa có ngày trống nên mình không lọc theo ngày này, nhưng sẽ ghi vào tin nhắn gửi chủ nhà.`,
		);
	for (const n of rc.notes) lines.push(n);
	const skippedBudget = Object.values(st).some(
		(x) => x.note === "hết ngân sách token của nhiệm vụ",
	);
	if (skippedBudget)
		lines.push(
			"Đã chạm ngân sách token của nhiệm vụ nên mình dừng các bước còn lại.",
		);

	const q = question(rc);
	if (!lines.length) {
		lines.push(
			requiredMissing(rc.brief).length
				? "Chào bạn! Mình giúp bạn tìm nhà thuê: tìm và so sánh các căn hợp nhu cầu, xem lịch trống và soạn sẵn tin nhắn cho chủ nhà."
				: `Mình vẫn nhớ bạn đang tìm ${briefSentence(rc)}.`,
		);
	}

	return {
		text: lines.join("\n"),
		listings: cards,
		comparison: rc.out.compare?.rows.length
			? {
					rows: rc.out.compare.rows,
					place: rc.out.distance?.place?.name ?? null,
					formula: r?.formula ?? "",
				}
			: null,
		card: cardOut
			? {
					...cardOut,
					preview: fillTime(cardOut.params.message, cardOut.params.slot),
				}
			: null,
		question: q,
		assumptions: assumptionsOf(rc),
		notes: rc.notes,
	};
}

/** Mức ngân sách để nới: giá căn rẻ nhất và giá trung vị (làm tròn lên 500 nghìn); không có dữ liệu thì +10%/+20%. */
function budgetSteps(prices: number[], current: number): number[] {
	const up = (x: number) => Math.ceil(x / 5e5) * 5e5;
	const raw = prices.length
		? [prices[0] ?? 0, prices[Math.floor(prices.length / 2)] ?? 0]
		: [current * 1.1, current * 1.2];
	return [...new Set(raw.map(up))].filter((x) => x > current);
}

/** Gắn nhãn phân biệt được cho các căn ứng viên (tin trùng tiêu đề vẫn khác nhau trên nút). */
function withChoiceLabels(
	cands: { id: string; title: string }[],
	map: Map<string, Listing>,
): { id: string; title: string; label?: string }[] {
	const full = cands.flatMap((c) => {
		const l = map.get(c.id);
		return l ? [l] : [];
	});
	if (full.length !== cands.length) return cands;
	const labels = choiceLabels(full);
	return cands.map((c, i) => ({ ...c, label: labels[i] }));
}
