import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { errorMessage, type SettingsView } from "@/lib/format";
import { client, orpc } from "@/utils/orpc";

const ROLES = [
	{ value: "renter", label: "Người thuê (renter)" },
	{ value: "guest", label: "Khách (guest)" },
	{ value: "owner", label: "Chủ nhà (owner)" },
] as const;

/** Thanh công cụ cố định cho giám khảo: mọi buổi đánh giá chạy giống nhau. */
export function ExaminerBar({
	settings,
	onSessionChange,
}: {
	settings: SettingsView;
	onSessionChange: () => void;
}) {
	const qc = useQueryClient();
	const fileRef = useRef<HTMLInputElement>(null);
	const [loadMode, setLoadMode] = useState<"append" | "replace">("append");
	const [clock, setClock] = useState(settings.clock.vn);
	const [taskId, setTaskId] = useState(settings.task_id);

	const refresh = async (sessionChanged: boolean) => {
		await qc.invalidateQueries();
		if (sessionChanged) onSessionChange();
	};
	const run = <T,>(fn: () => Promise<T>, ok: string, sessionChanged = false) =>
		fn()
			.then(async () => {
				toast.success(ok);
				await refresh(sessionChanged);
			})
			.catch((e) => toast.error(errorMessage(e)));

	const load = useMutation(
		orpc.examiner.load.mutationOptions({
			onSuccess: async (r) => {
				const skipped = r.listings.skipped.length;
				toast.success(
					`Đã nạp ${r.listings.loaded} tin, ${r.places.loaded} địa điểm (tổng ${r.total_listings} tin, ${r.duplicate_groups} nhóm tin trùng, ${r.injection_flagged} tin có chỉ dẫn lạ)${skipped ? `; bỏ qua ${skipped} tin lỗi` : ""}.`,
				);
				await refresh(false);
			},
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);

	async function onFile(file: File) {
		try {
			const data = JSON.parse(await file.text());
			load.mutate({ data, mode: loadMode });
		} catch {
			toast.error("File không phải JSON hợp lệ.");
		}
	}

	async function exportLog() {
		try {
			const log = await client.tokens.export();
			const blob = new Blob([JSON.stringify(log, null, 2)], {
				type: "application/json",
			});
			const a = document.createElement("a");
			a.href = URL.createObjectURL(blob);
			a.download = `gofind-log-${log.run_id}.json`;
			a.click();
			URL.revokeObjectURL(a.href);
		} catch (e) {
			toast.error(errorMessage(e));
		}
	}

	return (
		<header className="bg-muted/40 flex flex-wrap items-end gap-x-4 gap-y-2 border-b px-4 py-2 text-sm">
			<div className="mr-2 flex flex-col">
				<span className="font-semibold">GoFind AI Assistant</span>
				<span className="text-muted-foreground text-xs">
					run {settings.run_id} ·{" "}
					<Badge
						variant={settings.model.mode === "live" ? "default" : "outline"}
					>
						{settings.model.mode === "live"
							? `Model: ${settings.model.model}`
							: "Chế độ mock (chưa có API Key)"}
					</Badge>
				</span>
			</div>

			<div className="flex flex-col gap-1">
				<Label>Vai đang dùng</Label>
				<div className="flex gap-1">
					<Select
						items={ROLES}
						value={settings.role}
						onValueChange={(role) =>
							run(
								() =>
									client.examiner.setRole({
										role: role as "renter",
										ownerId:
											role === "owner"
												? (settings.owner_id ?? settings.owners[0]?.id ?? null)
												: null,
									}),
								"Đã đổi vai (phiên mới)",
								true,
							)
						}
					>
						<SelectTrigger className="w-44">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{ROLES.map((r) => (
								<SelectItem key={r.value} value={r.value}>
									{r.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					{settings.role === "owner" && (
						<Select
							items={settings.owners.map((o) => ({
								value: o.id,
								label: `${o.id} · ${o.name}`,
							}))}
							value={settings.owner_id ?? ""}
							onValueChange={(ownerId) =>
								run(
									() =>
										client.examiner.setRole({
											role: "owner",
											ownerId: String(ownerId),
										}),
									"Đã đổi chủ nhà",
									true,
								)
							}
						>
							<SelectTrigger className="w-44">
								<SelectValue placeholder="Chọn owner_id" />
							</SelectTrigger>
							<SelectContent>
								{settings.owners.map((o) => (
									<SelectItem key={o.id} value={o.id}>
										{o.id} · {o.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
				</div>
			</div>

			<form
				className="flex flex-col gap-1"
				onSubmit={(e) => {
					e.preventDefault();
					run(
						() => client.examiner.setClock({ value: clock }),
						"Đã đặt giờ hiện tại (giờ VN)",
					);
				}}
			>
				<Label htmlFor="clock">
					Bây giờ (giờ VN){settings.clock.simulated ? " · giả lập" : ""}
				</Label>
				<div className="flex gap-1">
					<Input
						id="clock"
						type="datetime-local"
						value={clock}
						onChange={(e) => setClock(e.target.value)}
						className="w-48"
					/>
					<Button type="submit" variant="outline">
						Đặt
					</Button>
					<Button
						type="button"
						variant="ghost"
						onClick={() =>
							run(
								() => client.examiner.setClock({ value: null }),
								"Đã về giờ thật",
							)
						}
					>
						Giờ thật
					</Button>
				</div>
			</form>

			<form
				className="flex flex-col gap-1"
				onSubmit={(e) => {
					e.preventDefault();
					run(
						() => client.examiner.setTaskId({ taskId }),
						`Các lần gọi model sau sẽ gắn mã ${taskId}`,
					);
				}}
			>
				<Label htmlFor="task">Mã nhiệm vụ</Label>
				<div className="flex gap-1">
					<Input
						id="task"
						value={taskId}
						onChange={(e) => setTaskId(e.target.value)}
						className="w-24"
						placeholder="T1"
					/>
					<Button
						type="submit"
						variant="outline"
						disabled={!taskId.trim() || taskId === settings.task_id}
					>
						Áp dụng
					</Button>
				</div>
			</form>

			<div className="flex flex-col gap-1">
				<Label>Nạp tin đăng (JSON)</Label>
				<div className="flex gap-1">
					<Select
						items={[
							{ value: "append", label: "Nạp thêm" },
							{ value: "replace", label: "Xoá hết rồi nạp" },
						]}
						value={loadMode}
						onValueChange={(v) => setLoadMode(v as "append" | "replace")}
					>
						<SelectTrigger className="w-36">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="append">Nạp thêm</SelectItem>
							<SelectItem value="replace">Xoá hết rồi nạp</SelectItem>
						</SelectContent>
					</Select>
					<input
						ref={fileRef}
						type="file"
						accept="application/json,.json"
						className="hidden"
						onChange={(e) => {
							const f = e.target.files?.[0];
							if (f) void onFile(f);
							e.target.value = "";
						}}
					/>
					<Button
						variant="outline"
						disabled={load.isPending}
						onClick={() => fileRef.current?.click()}
					>
						{load.isPending ? "Đang nạp…" : "Chọn file"}
					</Button>
				</div>
			</div>

			<div className="ml-auto flex gap-1">
				<Button variant="outline" onClick={exportLog}>
					Xuất nhật ký JSON
				</Button>
				<Button
					variant="outline"
					onClick={() =>
						run(
							() => client.examiner.newSession(),
							"Phiên mới (giữ bộ nhớ người dùng)",
							true,
						)
					}
				>
					Phiên mới
				</Button>
				<ResetButton
					onReset={() =>
						run(() => client.examiner.reset(), "Đã reset toàn bộ state", true)
					}
				/>
			</div>
		</header>
	);
}

/** Reset xoá cả nhật ký token nên cần bấm 2 lần để tránh bấm nhầm. */
function ResetButton({ onReset }: { onReset: () => void }) {
	const [armed, setArmed] = useState(false);
	return armed ? (
		<Button
			variant="destructive"
			onClick={() => {
				setArmed(false);
				onReset();
			}}
			onBlur={() => setArmed(false)}
			autoFocus
		>
			Bấm lần nữa để xoá hết
		</Button>
	) : (
		<Button variant="destructive" onClick={() => setArmed(true)}>
			Reset toàn bộ
		</Button>
	);
}
