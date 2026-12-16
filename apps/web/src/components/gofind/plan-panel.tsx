import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { errorMessage, type LogSummary, type TurnResult } from "@/lib/format";
import { orpc } from "@/utils/orpc";

type PlanView = NonNullable<TurnResult["plan"]>;
type Sub = PlanView["subtasks"][number];

const STATUS_VARIANT: Record<
	string,
	"default" | "secondary" | "outline" | "destructive"
> = {
	done: "default",
	awaiting_confirmation: "secondary",
	degraded: "outline",
	skipped: "outline",
	failed: "destructive",
	pending: "outline",
	running: "secondary",
};
const STATUS_LABEL: Record<string, string> = {
	done: "xong",
	awaiting_confirmation: "chờ xác nhận",
	degraded: "dự phòng",
	skipped: "bỏ qua",
	failed: "lỗi",
	pending: "chờ",
	running: "đang chạy",
};

export function PlanPanel({
	plan,
	taskId,
}: {
	plan: PlanView | null;
	taskId: string;
}) {
	const summary = useQuery(
		orpc.tokens.summary.queryOptions({ input: { taskId } }),
	);
	return (
		<div className="space-y-6 p-4 text-sm">
			{plan ? (
				<PlanDetail plan={plan} />
			) : (
				<p className="text-muted-foreground">
					Chưa có kế hoạch. Gửi một yêu cầu trong khung chat để hệ thống lập kế
					hoạch.
				</p>
			)}
			<section className="space-y-2">
				<h3 className="font-medium">Nhật ký token · nhiệm vụ {taskId}</h3>
				{summary.isLoading && (
					<p className="text-muted-foreground">Đang tải…</p>
				)}
				{summary.error && (
					<p className="text-destructive">
						Không tải được nhật ký: {errorMessage(summary.error)}
					</p>
				)}
				{summary.data && <LogView s={summary.data} />}
			</section>
		</div>
	);
}

function PlanDetail({ plan }: { plan: PlanView }) {
	const ratio = Math.min(1, plan.tokens_used / plan.token_budget);
	return (
		<section className="space-y-3">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="font-medium">
					Kế hoạch · ý định "{plan.intent}" ·{" "}
					<Badge variant={STATUS_VARIANT[plan.status] ?? "outline"}>
						{STATUS_LABEL[plan.status] ?? plan.status}
					</Badge>
				</h3>
				<span className="text-muted-foreground text-xs">{plan.plan_id}</span>
			</div>

			<div>
				<div className="flex justify-between text-xs">
					<span>
						Token đã dùng {plan.tokens_used} / ngân sách {plan.token_budget}
					</span>
					<span className="text-muted-foreground">
						≥80%: writer dùng mẫu · 100%: dừng
					</span>
				</div>
				<div
					className="bg-muted mt-1 h-2 w-full"
					role="progressbar"
					aria-valuenow={plan.tokens_used}
					aria-valuemax={plan.token_budget}
				>
					<div
						className={ratio >= 0.8 ? "bg-destructive h-2" : "bg-primary h-2"}
						style={{ width: `${ratio * 100}%` }}
					/>
				</div>
			</div>

			<p className="text-muted-foreground text-xs">
				Chạy song song:{" "}
				{plan.parallel_groups.length
					? plan.parallel_groups.map((g) => g.join(" ∥ ")).join("; ")
					: "không có"}{" "}
				· Điểm đồng bộ: {plan.sync_points.join(", ") || "không có"}
				{plan.dropped_steps.length
					? ` · Bước bị loại (ngoài catalog): ${plan.dropped_steps.join(", ")}`
					: ""}
			</p>

			<div className="rounded-md border">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>ID</TableHead>
							<TableHead>Bước</TableHead>
							<TableHead>Agent</TableHead>
							<TableHead>Phụ thuộc</TableHead>
							<TableHead>Trạng thái</TableHead>
							<TableHead className="text-right">Token / ngân sách</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{plan.subtasks.map((t) => (
							<SubtaskRow key={t.id} t={t} />
						))}
					</TableBody>
				</Table>
			</div>
		</section>
	);
}

function SubtaskRow({ t }: { t: Sub }) {
	return (
		<TableRow>
			<TableCell className="font-mono text-xs">{t.id}</TableCell>
			<TableCell>
				<details>
					<summary className="cursor-pointer">
						{t.step}
						{t.arg ? `:${t.arg}` : ""}
						{t.needs_confirmation && (
							<Badge variant="secondary" className="ml-1">
								cần xác nhận
							</Badge>
						)}
					</summary>
					<dl className="mt-2 grid max-w-xl grid-cols-[8rem_1fr] gap-x-2 gap-y-1 text-xs">
						<dt className="text-muted-foreground">goal</dt>
						<dd>{t.goal}</dd>
						<dt className="text-muted-foreground">allowed_tools</dt>
						<dd className="font-mono">{t.allowed_tools.join(", ")}</dd>
						<dt className="text-muted-foreground">inputs</dt>
						<dd className="font-mono">{t.inputs.join(", ")}</dd>
						<dt className="text-muted-foreground">output_schema</dt>
						<dd className="font-mono">{t.output_schema}</dd>
						<dt className="text-muted-foreground">done_when</dt>
						<dd className="font-mono">{t.done_when}</dd>
						<dt className="text-muted-foreground">budget</dt>
						<dd className="font-mono">
							in {t.budget.input_tokens} · out {t.budget.output_tokens} · calls{" "}
							{t.budget.model_calls} · {t.budget.timeout_ms} ms
						</dd>
						<dt className="text-muted-foreground">on_failure</dt>
						<dd>
							retry {t.on_failure.retries} · {t.on_failure.fallback}
							{t.on_failure.replan_if
								? ` · replan: ${t.on_failure.replan_if}`
								: ""}
						</dd>
					</dl>
				</details>
				{t.note && <p className="text-muted-foreground text-xs">{t.note}</p>}
			</TableCell>
			<TableCell className="text-xs">{t.agent}</TableCell>
			<TableCell className="font-mono text-xs">
				{t.depends_on.join(", ") || "—"}
			</TableCell>
			<TableCell>
				<Badge variant={STATUS_VARIANT[t.status] ?? "outline"}>
					{STATUS_LABEL[t.status] ?? t.status}
				</Badge>
			</TableCell>
			<TableCell className="text-right font-mono text-xs">
				{t.tokens_used} / {t.token_budget}
			</TableCell>
		</TableRow>
	);
}

function TotalsTable({
	title,
	rows,
}: {
	title: string;
	rows: LogSummary["by_task"];
}) {
	return (
		<div className="rounded-md border">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{title}</TableHead>
						<TableHead className="text-right">Lần gọi</TableHead>
						<TableHead className="text-right">Vào (cached)</TableHead>
						<TableHead className="text-right">Ra</TableHead>
						<TableHead className="text-right">Tổng</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((r) => (
						<TableRow key={r.key}>
							<TableCell className="font-mono text-xs">{r.key}</TableCell>
							<TableCell className="text-right">{r.calls}</TableCell>
							<TableCell className="text-right">
								{r.input_tokens} ({r.cached_input_tokens})
							</TableCell>
							<TableCell className="text-right">{r.output_tokens}</TableCell>
							<TableCell className="text-right font-medium">
								{r.total_tokens}
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

function LogView({ s }: { s: LogSummary }) {
	if (s.calls.length === 0)
		return (
			<p className="text-muted-foreground">
				Chưa có lần gọi model nào cho nhiệm vụ này. Các câu xử lý bằng code (0
				token) không tạo dòng nhật ký.
			</p>
		);
	return (
		<div className="space-y-3">
			<p>
				Tổng: {s.totals.calls} lần gọi · {s.totals.input_tokens} token vào (
				{s.totals.cached_input_tokens} cached) · {s.totals.output_tokens} token
				ra · <span className="font-medium">{s.totals.total_tokens} token</span>
			</p>
			<div className="grid gap-3 xl:grid-cols-2">
				<TotalsTable title="Theo lượt" rows={s.by_turn} />
				<TotalsTable title="Theo agent" rows={s.by_agent} />
			</div>
			<div className="rounded-md border">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>call_id</TableHead>
							<TableHead>Lượt</TableHead>
							<TableHead>Agent · subtask</TableHead>
							<TableHead>Mục đích</TableHead>
							<TableHead className="text-right">Vào / ra</TableHead>
							<TableHead>Nguồn số liệu</TableHead>
							<TableHead>Retry của</TableHead>
							<TableHead className="text-right">ms</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{s.calls.map((c) => (
							<TableRow key={c.call_id}>
								<TableCell className="font-mono text-xs">{c.call_id}</TableCell>
								<TableCell>{c.turn}</TableCell>
								<TableCell className="text-xs">
									{c.agent} · {c.subtask_id ?? "—"}
								</TableCell>
								<TableCell className="text-xs">
									{c.purpose}
									{c.error ? (
										<span className="text-destructive block">{c.error}</span>
									) : null}
								</TableCell>
								<TableCell className="text-right font-mono text-xs">
									{c.input_tokens} / {c.output_tokens}
								</TableCell>
								<TableCell>
									<Badge
										variant={
											c.usage_source === "provider" ? "default" : "outline"
										}
									>
										{c.usage_source}
									</Badge>
								</TableCell>
								<TableCell className="font-mono text-xs">
									{c.retry_of ?? "—"}
								</TableCell>
								<TableCell className="text-right text-xs">
									{c.latency_ms}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</div>
		</div>
	);
}
