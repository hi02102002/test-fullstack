import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { type ConfirmCardView, errorMessage, vnDateTime } from "@/lib/format";
import { orpc } from "@/utils/orpc";

type Params = ConfirmCardView["params"];
type Status =
	| { kind: "open" }
	| { kind: "done"; text: string }
	| { kind: "closed"; text: string };

const fill = (message: string, slot: string) =>
	message.split("{thoi_gian}").join(vnDateTime(slot));

/**
 * Thẻ xác nhận cho hành động cam kết. Token gắn với đúng bộ tham số đang hiển thị:
 * sửa bất kỳ trường nào thì phải "Lưu thay đổi" để nhận token mới, rồi mới xác nhận được.
 */
export function ConfirmCard({ card }: { card: ConfirmCardView }) {
	const qc = useQueryClient();
	const [token, setToken] = useState(card.token);
	const [signed, setSigned] = useState<Params>(card.params);
	const [draft, setDraft] = useState<Params>(card.params);
	const [status, setStatus] = useState<Status>({ kind: "open" });
	const dirty = JSON.stringify(draft) !== JSON.stringify(signed);
	const slots = [...new Set([card.params.slot, ...card.slot_options])].sort();

	const revise = useMutation(
		orpc.card.revise.mutationOptions({
			onSuccess: (r) => {
				if (!r.ok) return toast.error(r.message);
				setToken(r.card.token);
				setSigned(r.card.params as Params);
				setDraft(r.card.params as Params);
				toast.success("Đã lưu. Kiểm tra lại rồi bấm Xác nhận.");
			},
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);
	const confirm = useMutation(
		orpc.card.confirm.mutationOptions({
			onSuccess: async (r) => {
				if (!r.ok) {
					toast.error(r.message);
					if (r.reason !== "params_mismatch")
						setStatus({ kind: "closed", text: r.message });
					return;
				}
				setStatus({
					kind: "done",
					text: `Đã đặt lịch xem ${vnDateTime(r.executed.slot)}${r.executed.message_sent ? " và gửi tin cho chủ nhà (mô phỏng)" : ""}.`,
				});
				await qc.invalidateQueries();
			},
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);
	const cancel = useMutation(
		orpc.card.cancel.mutationOptions({
			onSuccess: () =>
				setStatus({
					kind: "closed",
					text: "Đã huỷ thẻ, không có gì được gửi đi.",
				}),
		}),
	);

	const busy = revise.isPending || confirm.isPending || cancel.isPending;
	const closed = status.kind !== "open";

	return (
		<section
			aria-label="Thẻ xác nhận"
			className="border-primary/40 bg-card rounded-md border-2 p-3 text-sm"
		>
			<h4 className="font-medium">Xác nhận đặt lịch xem nhà</h4>
			<p className="text-muted-foreground">
				{card.listing_title} · chủ nhà {card.owner_name} · mã{" "}
				{card.params.listing_id}
			</p>

			<div className="mt-3 grid gap-3">
				<div className="grid gap-1">
					<Label>
						Giờ xem
						{card.inferred_fields.includes("slot")
							? " (mình tự chọn, sửa được)"
							: ""}
					</Label>
					<Select
						items={slots.map((s) => ({ value: s, label: vnDateTime(s) }))}
						value={draft.slot}
						disabled={closed}
						onValueChange={(slot) => setDraft({ ...draft, slot: String(slot) })}
					>
						<SelectTrigger className="w-56">
							<SelectValue>{(v) => vnDateTime(String(v))}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{slots.map((s) => (
								<SelectItem key={s} value={s}>
									{vnDateTime(s)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				<div className="flex items-center gap-2">
					<Switch
						id={`send-${card.token.slice(0, 8)}`}
						checked={draft.send_message}
						disabled={closed}
						onCheckedChange={(v) =>
							setDraft({ ...draft, send_message: Boolean(v) })
						}
					/>
					<Label htmlFor={`send-${card.token.slice(0, 8)}`}>
						Gửi tin nhắn cho chủ nhà
					</Label>
				</div>

				{draft.send_message && (
					<div className="grid gap-1">
						<Label htmlFor={`msg-${card.token.slice(0, 8)}`}>
							Nội dung tin (giữ <code>{"{thoi_gian}"}</code> để tự điền giờ)
						</Label>
						<Textarea
							id={`msg-${card.token.slice(0, 8)}`}
							value={draft.message}
							disabled={closed}
							maxLength={600}
							onChange={(e) => setDraft({ ...draft, message: e.target.value })}
							rows={4}
						/>
						<p className="text-muted-foreground text-xs">
							Xem trước: {fill(draft.message, draft.slot)}
						</p>
					</div>
				)}
			</div>

			{status.kind === "open" ? (
				<div className="mt-3 flex flex-wrap items-center gap-2">
					{dirty ? (
						<Button
							disabled={busy}
							onClick={() => revise.mutate({ token, params: draft })}
						>
							Lưu thay đổi
						</Button>
					) : (
						<Button
							disabled={busy}
							onClick={() => confirm.mutate({ token, params: signed })}
						>
							{confirm.isPending ? "Đang xác nhận…" : "Xác nhận"}
						</Button>
					)}
					{dirty && (
						<Button
							variant="ghost"
							disabled={busy}
							onClick={() => setDraft(signed)}
						>
							Bỏ thay đổi
						</Button>
					)}
					<Button
						variant="ghost"
						disabled={busy}
						onClick={() => cancel.mutate({ token })}
					>
						Huỷ
					</Button>
					<span className="text-muted-foreground text-xs">
						Chưa có gì được thực hiện cho tới khi bạn bấm Xác nhận. Thẻ hết hạn
						lúc {vnDateTime(new Date(card.expires_at).toISOString())}.
					</span>
				</div>
			) : (
				<p
					className={
						status.kind === "done"
							? "mt-3 font-medium"
							: "text-muted-foreground mt-3"
					}
				>
					{status.text}
				</p>
			)}
		</section>
	);
}
