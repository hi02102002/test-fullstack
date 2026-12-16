import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { BriefPanel } from "@/components/gofind/brief-panel";
import { ChatPanel } from "@/components/gofind/chat-panel";
import { ExaminerBar } from "@/components/gofind/examiner-bar";
import { OwnerPanel } from "@/components/gofind/owner-panel";
import { PlanPanel } from "@/components/gofind/plan-panel";
import { SettingsPanel } from "@/components/gofind/settings-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, type TurnResult } from "@/lib/format";
import { type client, orpc } from "@/utils/orpc";

type PlanView = NonNullable<TurnResult["plan"]>;
type StoredPlan = NonNullable<Awaited<ReturnType<typeof client.plan.current>>>;

/** Dựng lại PlanView từ bản lưu trong DB (plan + state từng subtask). */
function fromStored(row: StoredPlan): PlanView {
	const plan = row.plan as PlanView["plan"];
	const state = row.state as Record<
		string,
		Partial<PlanView["subtasks"][number]>
	>;
	return {
		plan_id: plan.plan_id,
		task_id: plan.task_id,
		intent: plan.intent,
		status: row.status,
		tokens_used: row.tokensUsed,
		token_budget: plan.total_budget.tokens,
		parallel_groups: plan.parallel_groups,
		sync_points: plan.sync_points,
		dropped_steps: plan.dropped_steps,
		subtasks: plan.subtasks.map((t) => ({
			...t,
			status: "pending",
			tokens_used: 0,
			token_budget: 0,
			...state[t.id],
		})),
		plan,
	} as PlanView;
}

export const Route = createFileRoute("/")({
	component: App,
});

function App() {
	const settings = useQuery(orpc.settings.get.queryOptions());
	const current = useQuery(orpc.plan.current.queryOptions());
	const [lastTurn, setLastTurn] = useState<TurnResult | null>(null);

	if (settings.isLoading)
		return <p className="text-muted-foreground p-6 text-sm">Đang tải…</p>;
	if (settings.error || !settings.data)
		return (
			<p className="text-destructive p-6 text-sm">
				Không kết nối được backend: {errorMessage(settings.error)}. Kiểm tra
				container db/web đã chạy chưa.
			</p>
		);

	// Kế hoạch hiển thị: của lượt vừa chạy; nếu tải lại trang thì lấy kế hoạch mới nhất của phiên.
	const stored = current.data ? fromStored(current.data) : null;
	const plan =
		lastTurn?.plan && lastTurn.session_id === settings.data.session_id
			? lastTurn.plan
			: stored;

	return (
		<div className="grid h-svh grid-rows-[auto_1fr]">
			<ExaminerBar
				key={`${settings.data.run_id}-${settings.data.task_id}`}
				settings={settings.data}
				onSessionChange={() => setLastTurn(null)}
			/>
			<main className="grid min-h-0 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-1">
				<ChatPanel key={settings.data.session_id} onTurn={setLastTurn} />
				<Tabs
					defaultValue="brief"
					className="min-h-0 border-t lg:border-t-0 lg:border-l"
				>
					<TabsList
						variant="line"
						className="w-full justify-start border-b px-2"
					>
						<TabsTrigger value="brief">Search Brief</TabsTrigger>
						<TabsTrigger value="plan">Kế hoạch &amp; nhật ký</TabsTrigger>
						<TabsTrigger value="settings">Cài đặt model</TabsTrigger>
						{settings.data.role === "owner" && (
							<TabsTrigger value="mine">Tin của tôi</TabsTrigger>
						)}
					</TabsList>
					<TabsContent value="brief" className="min-h-0 overflow-y-auto">
						<BriefPanel />
					</TabsContent>
					<TabsContent value="plan" className="min-h-0 overflow-y-auto">
						<PlanPanel plan={plan} taskId={settings.data.task_id} />
					</TabsContent>
					{settings.data.role === "owner" && (
						<TabsContent value="mine" className="min-h-0 overflow-y-auto">
							<OwnerPanel ownerId={settings.data.owner_id} />
						</TabsContent>
					)}
					<TabsContent value="settings" className="min-h-0 overflow-y-auto">
						<SettingsPanel settings={settings.data} />
					</TabsContent>
				</Tabs>
			</main>
		</div>
	);
}
