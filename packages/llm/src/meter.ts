import { randomUUID } from "node:crypto";

// Một bản ghi = đúng một request HTTP tới model (hoặc một lần chạy mock).

export type UsageSource = "provider" | "estimated" | "mock";

export type CallContext = {
	runId: string;
	taskId: string;
	sessionId?: string | null;
	planId?: string | null;
	turn: number;
	agent: string;
	subtaskId?: string | null;
	purpose: string;
};

export type CallRecord = {
	call_id: string;
	run_id: string;
	task_id: string;
	session_id: string | null;
	plan_id: string | null;
	turn: number;
	agent: string;
	subtask_id: string | null;
	purpose: string;
	model: string;
	provider_host: string;
	mode: "live" | "mock";
	/** Đã gồm cả phần được cache. */
	input_tokens: number;
	cached_input_tokens: number;
	output_tokens: number;
	usage_source: UsageSource;
	estimated: boolean;
	retry_of: string | null;
	latency_ms: number;
	degraded: boolean;
	error: string | null;
	request_format: "tool" | "json" | "text" | "mock";
};

export interface CallSink {
	record(call: CallRecord): Promise<void> | void;
}

export function newCallId(): string {
	return `c_${randomUUID().slice(0, 12)}`;
}

/** Ước lượng thô ~4 ký tự / token, chỉ dùng khi provider không trả usage. */
export function estimateTokens(text: string): number {
	return Math.max(1, Math.ceil(text.length / 4));
}

export function memorySink(): CallSink & { calls: CallRecord[] } {
	const calls: CallRecord[] = [];
	return { calls, record: (c) => void calls.push(c) };
}
