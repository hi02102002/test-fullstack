import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorMessage, type SettingsView } from "@/lib/format";
import { orpc } from "@/utils/orpc";

/**
 * Cài đặt model (BYOK). Ô API Key chỉ giữ giá trị trong state của component cho tới khi gửi,
 * rồi xoá ngay; trình duyệt không lưu vào localStorage/sessionStorage/cookie.
 */
export function SettingsPanel({ settings }: { settings: SettingsView }) {
	const qc = useQueryClient();
	const m = settings.model;
	const [baseURL, setBaseURL] = useState(
		m.baseURL ?? "https://api.openai.com/v1",
	);
	const [model, setModel] = useState(m.model ?? "");
	const [apiKey, setApiKey] = useState("");
	const [test, setTest] = useState<string | null>(null);

	const refresh = () => qc.invalidateQueries();
	const save = useMutation(
		orpc.settings.setModel.mutationOptions({
			onSuccess: async () => {
				setApiKey("");
				toast.success("Đã lưu cài đặt model");
				await refresh();
			},
			onError: (e) => {
				setApiKey("");
				toast.error(errorMessage(e));
			},
		}),
	);
	const clear = useMutation(
		orpc.settings.clearKey.mutationOptions({
			onSuccess: async () => {
				toast.success("Đã xoá khoá khỏi bộ nhớ backend");
				await refresh();
			},
		}),
	);
	const natural = useMutation(
		orpc.settings.setNaturalReplies.mutationOptions({
			onSuccess: async (r) => {
				toast.success(
					r.natural_replies
						? "Đã bật trả lời tự nhiên bằng model"
						: "Đã tắt: trả lời bằng mẫu",
				);
				await refresh();
			},
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);
	const probe = useMutation(
		orpc.settings.test.mutationOptions({
			onSuccess: async (r) => {
				setTest(
					r.ok
						? `Kết nối được (${r.latency_ms} ms)`
						: `Không kết nối được: ${r.error?.message ?? "lỗi"}`,
				);
				await refresh();
			},
			onError: (e) => setTest(errorMessage(e)),
		}),
	);

	return (
		<div className="max-w-xl space-y-4 p-4 text-sm">
			<div className="flex flex-wrap items-center gap-2">
				<span>Trạng thái:</span>
				<Badge variant={m.mode === "live" ? "default" : "outline"}>
					{m.mode === "live" ? "Đang dùng model thật" : "Chế độ mock"}
				</Badge>
				{m.hasKey && <span className="font-mono">{m.keyMasked}</span>}
				{m.host && <span className="text-muted-foreground">→ {m.host}</span>}
			</div>

			<form
				className="space-y-3"
				autoComplete="off"
				onSubmit={(e) => {
					e.preventDefault();
					save.mutate({ baseURL, model, ...(apiKey ? { apiKey } : {}) });
				}}
			>
				<div className="grid gap-1">
					<Label htmlFor="baseurl">
						Base URL (tương thích OpenAI Chat Completions)
					</Label>
					<Input
						id="baseurl"
						value={baseURL}
						onChange={(e) => setBaseURL(e.target.value)}
						placeholder="https://api.openai.com/v1"
					/>
				</div>
				<div className="grid gap-1">
					<Label htmlFor="model">Tên model</Label>
					<Input
						id="model"
						value={model}
						onChange={(e) => setModel(e.target.value)}
						placeholder="gpt-4o-mini"
					/>
				</div>
				<div className="grid gap-1">
					<Label htmlFor="apikey">
						API Key {m.hasKey ? "(để trống = giữ khoá hiện tại)" : ""}
					</Label>
					<Input
						id="apikey"
						type="password"
						autoComplete="new-password"
						value={apiKey}
						onChange={(e) => setApiKey(e.target.value)}
						placeholder={m.hasKey ? (m.keyMasked ?? "") : "sk-…"}
					/>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button
						type="submit"
						disabled={save.isPending || !baseURL.trim() || !model.trim()}
					>
						Lưu
					</Button>
					<Button
						type="button"
						variant="outline"
						disabled={!m.hasKey || probe.isPending}
						onClick={() => probe.mutate({})}
					>
						{probe.isPending ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
					</Button>
					<Button
						type="button"
						variant="destructive"
						disabled={!m.hasKey}
						onClick={() => clear.mutate({})}
					>
						Xoá khoá
					</Button>
				</div>
				{test && <p>{test}</p>}
			</form>

			<div className="space-y-1 rounded-md border p-3">
				<div className="flex items-center gap-2">
					<Switch
						id="natural"
						checked={settings.natural_replies}
						disabled={natural.isPending}
						onCheckedChange={(v) => natural.mutate({ enabled: Boolean(v) })}
					/>
					<Label htmlFor="natural">Trả lời tự nhiên bằng model</Label>
				</div>
				<p className="text-muted-foreground text-xs">
					Mặc định tắt: câu trả lời được ghép bằng mẫu, 0 token. Bật lên thì mỗi
					lượt gọi model thêm một lần để viết lại câu chữ (thêm khoảng 300–800
					token, ghi log với agent "responder"). Dữ kiện vẫn do code tính; bản
					viết lại thiếu giá hoặc có số điện thoại thì giữ bản mẫu. Chỉ chạy khi
					có API Key.
				</p>
			</div>

			<p className="text-muted-foreground text-xs">
				Khoá chỉ nằm trong bộ nhớ tiến trình backend, chỉ được gửi tới base URL
				ở trên, luôn hiển thị dạng che, và không ghi vào cơ sở dữ liệu, file,
				log hay nhật ký xuất ra. Khởi động lại backend thì phải nhập lại. Chưa
				có khoá thì hệ thống chạy chế độ mock để xem luồng. Lần kiểm tra kết nối
				cũng được ghi vào nhật ký token.
			</p>
		</div>
	);
}
