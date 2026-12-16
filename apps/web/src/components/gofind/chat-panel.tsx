import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SendHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
	Message,
	MessageContent,
	MessageFooter,
} from "@/components/ui/message";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, type QuickReply, type TurnResult } from "@/lib/format";
import { orpc } from "@/utils/orpc";

import { ConfirmCard } from "./confirm-card";
import { CompareTable, ListingCard } from "./listing-card";

type Entry = {
	id: string;
	sender: "user" | "assistant";
	text: string;
	reply?: TurnResult;
};

const EXAMPLES = [
	"Tìm căn 2 phòng ngủ ở Bình Thạnh, tối đa 12 triệu, nuôi mèo được",
	"Có căn nào mới không?",
	"Căn thứ 2 đi",
];

export function ChatPanel({ onTurn }: { onTurn: (r: TurnResult) => void }) {
	const qc = useQueryClient();
	const [entries, setEntries] = useState<Entry[]>([]);
	const [text, setText] = useState("");

	// Hội thoại của phiên hiện tại (đã che số khi lưu ở backend).
	// Chỉ dùng để khởi tạo khi mở trang / đổi phiên. Không tải lại khi focus tab: tải lại sẽ thay toàn bộ
	// danh sách bằng id khác, mọi tin nhắn bị vẽ lại và khung chat bị giật.
	const history = useQuery({
		...orpc.chat.history.queryOptions(),
		staleTime: Number.POSITIVE_INFINITY,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
	const [initialized, setInitialized] = useState(false);
	useEffect(() => {
		if (!history.data || initialized) return;
		setInitialized(true);
		setEntries(
			history.data.messages.map((m) => ({
				id: String(m.id),
				sender: m.sender === "user" ? "user" : "assistant",
				text: m.content,
				reply:
					m.sender === "assistant"
						? ((m.payload as TurnResult | null) ?? undefined)
						: undefined,
			})),
		);
	}, [history.data, initialized]);

	const afterTurn = async (userText: string, r: TurnResult) => {
		setEntries((e) => [
			...e,
			{ id: `u${r.turn}-${e.length}`, sender: "user", text: userText },
			{
				id: `a${r.turn}-${e.length}`,
				sender: "assistant",
				text: r.text,
				reply: r,
			},
		]);
		onTurn(r);
		await qc.invalidateQueries({
			predicate: (q) => !JSON.stringify(q.queryKey).includes("history"),
		});
	};

	const send = useMutation(
		orpc.chat.send.mutationOptions({
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);
	const action = useMutation(
		orpc.chat.action.mutationOptions({
			onError: (e) => toast.error(errorMessage(e)),
		}),
	);
	const busy = send.isPending || action.isPending;

	function submit(value: string) {
		const t = value.trim();
		if (!t || busy) return;
		setText("");
		send.mutate(
			{ text: t },
			{ onSuccess: (r) => afterTurn(t, r as TurnResult) },
		);
	}
	function pick(q: QuickReply) {
		if (busy) return;
		action.mutate(
			{ action: q.action as never, label: q.label },
			{ onSuccess: (r) => afterTurn(`[chọn] ${q.label}`, r as TurnResult) },
		);
	}

	const lastAssistant = [...entries]
		.reverse()
		.find((e) => e.sender === "assistant")?.id;

	return (
		<section className="flex min-h-0 flex-col" aria-label="Trò chuyện">
			<MessageScrollerProvider autoScroll defaultScrollPosition="end">
				<MessageScroller className="min-h-0 flex-1">
					<MessageScrollerViewport aria-label="Hội thoại">
						<MessageScrollerContent className="gap-4 p-4">
							{entries.length === 0 && !history.isLoading && (
								<EmptyChat onExample={submit} />
							)}
							{entries.map((e) => (
								<MessageScrollerItem
									key={e.id}
									messageId={e.id}
									scrollAnchor={e.sender === "user"}
								>
									{e.sender === "user" ? (
										<Message align="end">
											<MessageContent>
												<Bubble align="end">
													<BubbleContent className="text-sm whitespace-pre-line">
														{e.text}
													</BubbleContent>
												</Bubble>
											</MessageContent>
										</Message>
									) : (
										<AssistantMessage
											entry={e}
											interactive={e.id === lastAssistant && !busy}
											onPick={pick}
										/>
									)}
								</MessageScrollerItem>
							))}
						</MessageScrollerContent>
					</MessageScrollerViewport>
					<MessageScrollerButton direction="end" />
				</MessageScroller>
			</MessageScrollerProvider>

			{/* Trạng thái nằm ngoài danh sách tin nhắn để không chèn/xoá phần tử trong vùng cuộn. */}
			<p
				className="text-muted-foreground h-5 border-t px-3 pt-1 text-xs"
				aria-live="polite"
			>
				{busy ? "Đang xử lý…" : ""}
			</p>
			<form
				className="flex items-end gap-2 p-3"
				onSubmit={(e) => {
					e.preventDefault();
					submit(text);
				}}
			>
				<Textarea
					value={text}
					onChange={(e) => setText(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							submit(text);
						}
					}}
					placeholder="Nhập nhu cầu, vd: tìm căn 2PN Phú Nhuận tầm 10 củ, xem thứ 7 tuần sau"
					rows={2}
					maxLength={1000}
					aria-label="Tin nhắn"
				/>
				<Button type="submit" disabled={busy || !text.trim()} aria-label="Gửi">
					<SendHorizontal />
				</Button>
			</form>
		</section>
	);
}

function EmptyChat({ onExample }: { onExample: (t: string) => void }) {
	return (
		<div className="mx-auto max-w-md pt-10 text-center text-sm">
			<p className="font-medium">Bắt đầu bằng nhu cầu thuê nhà của bạn.</p>
			<p className="text-muted-foreground">
				Mình nhớ nhu cầu qua các phiên, tự tìm và so sánh trước, và chỉ hỏi khi
				còn thiếu.
			</p>
			<div className="mt-4 flex flex-col gap-2">
				{EXAMPLES.map((ex) => (
					<Button
						key={ex}
						variant="outline"
						className="h-auto py-2 whitespace-normal"
						onClick={() => onExample(ex)}
					>
						{ex}
					</Button>
				))}
			</div>
		</div>
	);
}

function AssistantMessage({
	entry,
	interactive,
	onPick,
}: {
	entry: Entry;
	interactive: boolean;
	onPick: (q: QuickReply) => void;
}) {
	const r = entry.reply;
	return (
		<Message>
			<MessageContent className="max-w-[95%]">
				<Bubble variant="muted" className="max-w-full">
					<BubbleContent className="text-sm whitespace-pre-line">
						{entry.text}
					</BubbleContent>
				</Bubble>

				{r && r.listings.length > 0 && (
					<div className="grid gap-2 md:grid-cols-2">
						{r.listings.map((l) => (
							<ListingCard key={l.id} l={l} />
						))}
					</div>
				)}
				{r?.comparison && <CompareTable comparison={r.comparison} />}
				{r?.card && <ConfirmCard card={r.card} />}

				{r && r.assumptions.length > 0 && (
					<div className="bg-muted/60 rounded-md px-3 py-2 text-xs">
						<p className="font-medium">
							Giả định mình đã dùng (sửa trong tab Search Brief):
						</p>
						<ul className="list-disc pl-4">
							{r.assumptions.map((a) => (
								<li key={a}>{a}</li>
							))}
						</ul>
					</div>
				)}

				{r?.question && (
					<div className="space-y-2">
						<Bubble variant="outline" className="max-w-full">
							<BubbleContent className="text-sm font-medium">
								{r.question.question}
							</BubbleContent>
						</Bubble>
						<div className="flex flex-wrap gap-2">
							{r.question.quick_replies.map((q) => (
								<Button
									key={q.label}
									size="sm"
									variant="outline"
									disabled={!interactive}
									onClick={() => onPick(q)}
								>
									{q.label}
								</Button>
							))}
						</div>
					</div>
				)}

				{r && (
					<MessageFooter className="gap-2 px-0">
						<Badge variant="outline">{r.task_id}</Badge>
						lượt {r.turn} · {r.tokens} token ·{" "}
						{r.nlu_source === "fastpath"
							? "hiểu bằng code (0 token)"
							: r.nlu_source === "model"
								? "hiểu bằng model"
								: "hiểu bằng regex (mock)"}
					</MessageFooter>
				)}
			</MessageContent>
		</Message>
	);
}
