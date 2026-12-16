import { useQuery } from "@tanstack/react-query";

import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { errorMessage, PET_LABEL, vnd } from "@/lib/format";
import { orpc } from "@/utils/orpc";

/**
 * "Tin của tôi" cho vai owner. Dữ liệu lấy qua ListingService theo vai: đây là chỗ duy nhất
 * owner thấy số điện thoại đầy đủ, và chỉ của chính tin mình.
 */
export function OwnerPanel({ ownerId }: { ownerId: string | null }) {
	const mine = useQuery(orpc.listings.mine.queryOptions());

	if (!ownerId)
		return (
			<p className="text-muted-foreground p-4 text-sm">
				Chọn owner_id ở thanh trên cùng.
			</p>
		);
	if (mine.isLoading)
		return <p className="text-muted-foreground p-4 text-sm">Đang tải…</p>;
	if (mine.error)
		return (
			<p className="text-destructive p-4 text-sm">
				Không tải được tin: {errorMessage(mine.error)}
			</p>
		);
	if (!mine.data?.length)
		return (
			<p className="text-muted-foreground p-4 text-sm">
				Owner {ownerId} chưa có tin nào trong dữ liệu đã nạp.
			</p>
		);

	return (
		<div className="space-y-2 p-4 text-sm">
			<p className="text-muted-foreground">
				Tin của owner {ownerId}. Số điện thoại hiện đầy đủ vì bạn là chủ của
				chính các tin này; người thuê, khách và model chỉ thấy dạng che.
			</p>
			<div className="overflow-x-auto rounded-md border">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Mã</TableHead>
							<TableHead>Tiêu đề</TableHead>
							<TableHead className="text-right">Giá</TableHead>
							<TableHead>Thú nuôi</TableHead>
							<TableHead>Số điện thoại</TableHead>
							<TableHead>Trạng thái</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{mine.data.map((l) => (
							<TableRow key={l.id}>
								<TableCell className="font-mono text-xs">{l.id}</TableCell>
								<TableCell>
									{l.title}
									{l.description && (
										<p className="text-muted-foreground text-xs">
											{l.description}
										</p>
									)}
								</TableCell>
								<TableCell className="text-right">{vnd(l.price_vnd)}</TableCell>
								<TableCell>{PET_LABEL[l.pet_policy] ?? l.pet_policy}</TableCell>
								<TableCell className="font-mono">{l.contact.phone}</TableCell>
								<TableCell>{l.status}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</div>
		</div>
	);
}
