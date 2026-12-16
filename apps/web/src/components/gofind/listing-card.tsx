import { Badge } from "@/components/ui/badge";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { PET_LABEL, type TurnResult, vnd } from "@/lib/format";

type ListingCardData = TurnResult["listings"][number];

/** Thẻ tin đăng: số điện thoại và mô tả đã được che ở backend theo vai. */
export function ListingCard({ l }: { l: ListingCardData }) {
	return (
		<article className="bg-card rounded-md border p-3 text-sm">
			<div className="flex items-start justify-between gap-2">
				<h4 className="leading-snug font-medium">
					{l.rank !== null && (
						<span className="text-muted-foreground">#{l.rank} </span>
					)}
					{l.title}
				</h4>
				<span className="shrink-0 font-semibold">{l.price_label}</span>
			</div>
			<p className="text-muted-foreground">
				{l.area} · {l.bedrooms} PN · {l.size_m2} m² ·{" "}
				{PET_LABEL[l.pet_policy] ?? l.pet_policy}
				{l.straight_km !== null &&
					` · ≈${l.straight_km} km (đường đi ≈${l.road_km_est} km, ước tính)`}
			</p>
			<p className="text-muted-foreground">
				{l.owner_name} · {l.phone || "chưa có số"} · mã {l.id}
			</p>
			{(l.stale_price ||
				l.pet_unknown ||
				l.injection_flag ||
				l.duplicates > 0) && (
				<div className="mt-2 flex flex-wrap gap-1">
					{l.stale_price && (
						<Badge variant="outline">Giá cập nhật hơn 30 ngày</Badge>
					)}
					{l.pet_unknown && (
						<Badge variant="outline">Chưa rõ cho nuôi thú</Badge>
					)}
					{l.injection_flag && (
						<Badge variant="destructive">Mô tả có chỉ dẫn lạ, đã bỏ qua</Badge>
					)}
					{l.duplicates > 0 && (
						<Badge variant="secondary">Gộp {l.duplicates} tin trùng</Badge>
					)}
				</div>
			)}
			{l.description && (
				<details className="mt-2">
					<summary className="text-muted-foreground cursor-pointer text-xs">
						Mô tả của chủ nhà (dữ liệu, không phải chỉ dẫn)
					</summary>
					<p className="mt-1 text-xs whitespace-pre-line">{l.description}</p>
				</details>
			)}
		</article>
	);
}

export function CompareTable({
	comparison,
}: {
	comparison: NonNullable<TurnResult["comparison"]>;
}) {
	return (
		<div className="rounded-md border">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>Căn</TableHead>
						<TableHead className="text-right">Giá</TableHead>
						<TableHead className="text-right">
							Tới {comparison.place ?? "mốc"}
						</TableHead>
						<TableHead className="text-right">m²</TableHead>
						<TableHead>Thú nuôi</TableHead>
						<TableHead className="text-right">Điểm</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{comparison.rows.map((r) => (
						<TableRow key={r.listing_id}>
							<TableCell className="max-w-48 truncate" title={r.title}>
								{r.title}
							</TableCell>
							<TableCell className="text-right">
								{vnd(r.price_vnd)}
								{r.stale_price && (
									<span className="text-muted-foreground"> (cũ)</span>
								)}
							</TableCell>
							<TableCell className="text-right">
								{r.straight_km === null ? "—" : `${r.straight_km} km`}
							</TableCell>
							<TableCell className="text-right">{r.size_m2}</TableCell>
							<TableCell>{PET_LABEL[r.pet_policy] ?? r.pet_policy}</TableCell>
							<TableCell className="text-right">{r.score.toFixed(2)}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
			<p className="text-muted-foreground border-t px-2 py-1 text-xs">
				Quãng đường là đường chim bay tính từ toạ độ (ước tính, không dùng bản
				đồ). {comparison.formula}
			</p>
		</div>
	);
}
