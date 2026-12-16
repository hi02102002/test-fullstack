import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { type BriefView, errorMessage, vnDateTime, vnd } from "@/lib/format";
import { orpc } from "@/utils/orpc";

type Key = keyof Omit<BriefView["brief"], "pending_conflict">;

const ROWS: { key: Key; label: string; hint: string }[] = [
	{ key: "areas", label: "Khu vực", hint: "Bình Thạnh, Phú Nhuận" },
	{ key: "budget_max", label: "Ngân sách tối đa", hint: "12 triệu" },
	{ key: "budget_min", label: "Ngân sách tối thiểu", hint: "8 triệu" },
	{ key: "bedrooms", label: "Phòng ngủ", hint: "2" },
	{ key: "pets", label: "Thú nuôi", hint: "mèo" },
	{ key: "size_min", label: "Diện tích tối thiểu (m²)", hint: "50" },
	{ key: "anchor_place", label: "Địa điểm mốc", hint: "quận 1" },
	{ key: "move_in_date", label: "Ngày dọn vào", hint: "25/12" },
	{ key: "viewing_date", label: "Ngày xem nhà", hint: "thứ 7 này" },
	{ key: "viewing_time", label: "Giờ xem nhà", hint: "9h sáng" },
];

const STATUS: Record<
	string,
	{
		label: string;
		variant: "default" | "secondary" | "outline" | "destructive";
	}
> = {
	confirmed: { label: "Đã chốt", variant: "default" },
	inferred: { label: "Suy ra", variant: "secondary" },
	stale: { label: "Đã lâu", variant: "outline" },
	missing: { label: "Chưa có", variant: "outline" },
};
const SOURCE: Record<string, string> = {
	user_said: "bạn nói",
	user_edit: "bạn sửa",
	quick_reply: "bạn chọn",
	model_inferred: "AI suy ra",
	default: "mặc định",
};

function show(key: Key, value: unknown): string {
	if (value === null || value === undefined) return "—";
	if (
		(key === "budget_max" || key === "budget_min") &&
		typeof value === "number"
	)
		return vnd(value);
	if (key === "pets" && Array.isArray(value))
		return value
			.map((p) => (p === "cat" ? "mèo" : p === "dog" ? "chó" : p))
			.join(", ");
	if (Array.isArray(value)) return value.join(", ");
	return String(value);
}

export function BriefPanel() {
	const qc = useQueryClient();
	const brief = useQuery(orpc.brief.get.queryOptions());
	const [editing, setEditing] = useState<Key | null>(null);
	const [raw, setRaw] = useState("");

	const done = async () => {
		setEditing(null);
		await qc.invalidateQueries({ queryKey: orpc.brief.get.queryKey() });
	};
	const opts = {
		onSuccess: done,
		onError: (e: unknown) => toast.error(errorMessage(e)),
	};
	const update = useMutation(orpc.brief.update.mutationOptions(opts));
	const confirm = useMutation(orpc.brief.confirm.mutationOptions(opts));
	const clear = useMutation(orpc.brief.clear.mutationOptions(opts));
	const clearAll = useMutation(orpc.brief.clearAll.mutationOptions(opts));

	if (brief.isLoading)
		return (
			<p className="text-muted-foreground p-4 text-sm">
				Đang tải Search Brief…
			</p>
		);
	if (brief.error || !brief.data)
		return (
			<p className="text-destructive p-4 text-sm">
				Không tải được Search Brief: {errorMessage(brief.error)}
			</p>
		);

	const b = brief.data.brief;
	const conflict = b.pending_conflict;

	return (
		<div className="space-y-3 p-4 text-sm">
			<p className="text-muted-foreground">
				Những gì mình đang nhớ về nhu cầu của bạn
				{brief.data.scope === "session"
					? " (vai khách: chỉ nhớ trong phiên này)"
					: " (nhớ qua các phiên)"}
				. Sửa bằng chữ như khi chat, ví dụ "10 củ" hay "thứ 7 tuần sau". Số điện
				thoại và giấy tờ cá nhân không bao giờ được lưu ở đây.
			</p>

			{conflict && (
				<Alert>
					<AlertTitle>
						Đang có mâu thuẫn ở "
						{ROWS.find((r) => r.key === conflict.key)?.label}"
					</AlertTitle>
					<AlertDescription>
						Đã chốt {show(conflict.key as Key, conflict.current)}, vừa nói{" "}
						{show(conflict.key as Key, conflict.proposed)}. Trả lời câu hỏi
						trong khung chat hoặc sửa trực tiếp ở dưới.
					</AlertDescription>
				</Alert>
			)}

			{brief.data.required_missing.length > 0 && (
				<p className="text-muted-foreground">
					Còn thiếu để tìm chính xác:{" "}
					{brief.data.required_missing
						.map((k) => ROWS.find((r) => r.key === k)?.label)
						.join(", ")}
					.
				</p>
			)}

			<div className="overflow-x-auto rounded-md border">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Tiêu chí</TableHead>
							<TableHead>Giá trị</TableHead>
							<TableHead>Trạng thái</TableHead>
							<TableHead>Nguồn · lúc chốt</TableHead>
							<TableHead className="text-right">Thao tác</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{ROWS.map(({ key, label, hint }) => {
							const c = b[key];
							const st = STATUS[c.status] ?? STATUS.missing;
							return (
								<TableRow key={key}>
									<TableCell className="font-medium">{label}</TableCell>
									<TableCell>
										{editing === key ? (
											<form
												className="flex gap-1"
												onSubmit={(e) => {
													e.preventDefault();
													update.mutate({ key, raw });
												}}
											>
												<Input
													autoFocus
													value={raw}
													onChange={(e) => setRaw(e.target.value)}
													placeholder={hint}
													className="h-7 w-40"
												/>
												<Button
													size="sm"
													type="submit"
													disabled={!raw.trim() || update.isPending}
												>
													Lưu
												</Button>
												<Button
													size="sm"
													variant="ghost"
													type="button"
													onClick={() => setEditing(null)}
												>
													Huỷ
												</Button>
											</form>
										) : key === "anchor_place" && c.raw ? (
											`${c.raw} (${show(key, c.value)})`
										) : (
											show(key, c.value)
										)}
									</TableCell>
									<TableCell>
										<Badge variant={st?.variant}>{st?.label}</Badge>
									</TableCell>
									<TableCell className="text-muted-foreground text-xs">
										{c.source ? (SOURCE[c.source] ?? c.source) : "—"}
										{c.set_at ? ` · ${vnDateTime(c.set_at)}` : ""}
										{c.raw
											? ` · "${c.raw.length > 32 ? `${c.raw.slice(0, 31)}…` : c.raw}"`
											: ""}
									</TableCell>
									<TableCell className="text-right">
										{editing !== key && (
											<div className="flex justify-end gap-1">
												{(c.status === "inferred" || c.status === "stale") && (
													<Button
														size="sm"
														variant="outline"
														onClick={() => confirm.mutate({ key })}
													>
														Đúng rồi
													</Button>
												)}
												<Button
													size="sm"
													variant="ghost"
													onClick={() => {
														setEditing(key);
														setRaw("");
													}}
												>
													Sửa
												</Button>
												{c.value !== null && (
													<Button
														size="sm"
														variant="ghost"
														onClick={() => clear.mutate({ key })}
													>
														Xoá
													</Button>
												)}
											</div>
										)}
									</TableCell>
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			</div>

			<Button
				variant="outline"
				onClick={() => clearAll.mutate({})}
				disabled={clearAll.isPending}
			>
				Xoá tất cả điều AI nhớ về tôi
			</Button>
		</div>
	);
}
