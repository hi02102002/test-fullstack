import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, tool } from "ai";
import { z } from "zod";

import { type FetchLike, guardedFetch } from "./guard";
import { readSecret } from "./keystore";
import {
	type CallContext,
	type CallRecord,
	type CallSink,
	estimateTokens,
	newCallId,
} from "./meter";
import { type SafeError, safeError } from "./redact";

// Cổng DUY NHẤT tới model. Mỗi request HTTP được ghi đúng một CallRecord, kể cả khi lỗi.
// AI SDK: maxRetries = 0 (tự retry ở đây để ghi retry_of), 1 step, tool không có execute.

export type StructuredRequest<T> = {
	ctx: CallContext;
	sink: CallSink;
	system: string;
	prompt: string;
	schema: z.ZodType<T>;
	toolName: string;
	toolDescription: string;
	maxOutputTokens: number;
	/** Không gọi nếu ước lượng input vượt mức này. */
	maxInputTokens?: number;
	/** Số lần thử lại sau lần đầu (mặc định 1). */
	retries?: number;
	/** Chạy khi chưa có API Key (chế độ mock). */
	mock: () => T;
	degraded?: boolean;
	/** Chỉ để test. */
	fetchImpl?: FetchLike;
};

export type StructuredResult<T> = {
	data: T | null;
	calls: CallRecord[];
	tokens: number;
	error: SafeError | null;
	mode: "live" | "mock";
};

type Format = "tool" | "json";

function jsonInstruction(schema: z.ZodType): string {
	return `\n\nChỉ trả về MỘT JSON object, không markdown, đúng JSON Schema sau:\n${JSON.stringify(z.toJSONSchema(schema))}`;
}

function extractJson(text: string): unknown {
	const a = text.indexOf("{");
	const b = text.lastIndexOf("}");
	if (a < 0 || b <= a) return undefined;
	try {
		return JSON.parse(text.slice(a, b + 1));
	} catch {
		return undefined;
	}
}

function toolUnsupported(e: SafeError): boolean {
	return (
		e.status !== null &&
		[400, 404, 422, 500, 501].includes(e.status) &&
		/tool|function|not support|unsupported/i.test(e.message)
	);
}

function base(
	ctx: CallContext,
	model: string,
	host: string,
	mode: "live" | "mock",
): Omit<
	CallRecord,
	| "call_id"
	| "input_tokens"
	| "cached_input_tokens"
	| "output_tokens"
	| "usage_source"
	| "estimated"
	| "retry_of"
	| "latency_ms"
	| "error"
	| "request_format"
> {
	return {
		run_id: ctx.runId,
		task_id: ctx.taskId,
		session_id: ctx.sessionId ?? null,
		plan_id: ctx.planId ?? null,
		turn: ctx.turn,
		agent: ctx.agent,
		subtask_id: ctx.subtaskId ?? null,
		purpose: ctx.purpose,
		model,
		provider_host: host,
		mode,
		degraded: false,
	};
}

export async function callStructured<T>(
	req: StructuredRequest<T>,
): Promise<StructuredResult<T>> {
	const secret = readSecret();
	const calls: CallRecord[] = [];
	const push = async (c: CallRecord) => {
		calls.push(c);
		await req.sink.record(c);
	};

	// Chế độ mock: không có request nào, vẫn ghi một dòng 0 token để thấy luồng.
	if (!secret?.apiKey) {
		const started = Date.now();
		const data = req.mock();
		await push({
			...base(req.ctx, secret?.model ?? "mock", "mock", "mock"),
			call_id: newCallId(),
			input_tokens: 0,
			cached_input_tokens: 0,
			output_tokens: 0,
			usage_source: "mock",
			estimated: false,
			retry_of: null,
			latency_ms: Date.now() - started,
			degraded: req.degraded ?? false,
			error: null,
			request_format: "mock",
		});
		return { data, calls, tokens: 0, error: null, mode: "mock" };
	}

	const host = new URL(secret.baseURL).host;
	const promptEstimate = estimateTokens(
		req.system + req.prompt + JSON.stringify(z.toJSONSchema(req.schema)),
	);
	if (req.maxInputTokens !== undefined && promptEstimate > req.maxInputTokens) {
		return {
			data: null,
			calls,
			tokens: 0,
			error: {
				status: null,
				code: "input_over_budget",
				message: `estimated ${promptEstimate} > ${req.maxInputTokens}`,
			},
			mode: "live",
		};
	}

	const retries = req.retries ?? 1;
	let format: Format = "tool";
	let prev: string | null = null;
	let lastError: SafeError | null = null;

	for (let attempt = 0; attempt <= retries; attempt++) {
		const callId = newCallId();
		let requests = 0;
		const started = Date.now();
		const provider = createOpenAICompatible({
			name: "byok",
			baseURL: secret.baseURL,
			apiKey: secret.apiKey,
			includeUsage: true,
			fetch: guardedFetch(secret.baseURL, req.fetchImpl ?? fetch, () => {
				requests += 1;
			}),
		});
		const model = provider.chatModel(secret.model);
		const record = (over: Partial<CallRecord>): CallRecord => ({
			...base(req.ctx, secret.model, host, "live"),
			call_id: callId,
			input_tokens: 0,
			cached_input_tokens: 0,
			output_tokens: 0,
			usage_source: "provider",
			estimated: false,
			retry_of: prev,
			latency_ms: Date.now() - started,
			degraded: req.degraded ?? false,
			error: null,
			request_format: format,
			...over,
		});

		try {
			const res =
				format === "tool"
					? await generateText({
							model,
							system: req.system,
							prompt: req.prompt,
							tools: {
								[req.toolName]: tool({
									description: req.toolDescription,
									inputSchema: req.schema,
								}),
							},
							toolChoice: { type: "tool", toolName: req.toolName },
							maxRetries: 0,
							maxOutputTokens: req.maxOutputTokens,
							temperature: 0,
						})
					: await generateText({
							model,
							system: req.system + jsonInstruction(req.schema),
							prompt: req.prompt,
							maxRetries: 0,
							maxOutputTokens: req.maxOutputTokens,
							temperature: 0,
						});

			const u = res.usage;
			const hasUsage =
				typeof u?.inputTokens === "number" &&
				typeof u?.outputTokens === "number";
			const input = hasUsage ? (u.inputTokens as number) : promptEstimate;
			const output = hasUsage
				? (u.outputTokens as number)
				: estimateTokens(res.text ?? JSON.stringify(res.toolCalls ?? []));
			const raw =
				format === "tool"
					? (res.toolCalls?.[0]?.input ?? extractJson(res.text ?? ""))
					: extractJson(res.text ?? "");
			const parsed = req.schema.safeParse(raw);

			await push(
				record({
					input_tokens: input,
					cached_input_tokens: u?.inputTokenDetails?.cacheReadTokens ?? 0,
					output_tokens: output,
					usage_source: hasUsage ? "provider" : "estimated",
					estimated: !hasUsage,
					error: parsed.success ? null : "schema_mismatch",
				}),
			);
			await recordExtraRequests(requests, record, push, promptEstimate);

			if (parsed.success) {
				return {
					data: parsed.data,
					calls,
					tokens: sumTokens(calls),
					error: null,
					mode: "live",
				};
			}
			lastError = {
				status: null,
				code: "schema_mismatch",
				message: parsed.error.issues[0]?.message ?? "invalid output",
			};
		} catch (err) {
			const se = safeError(err, [secret.apiKey]);
			lastError = se;
			await push(
				record({
					input_tokens: requests > 0 ? promptEstimate : 0,
					usage_source: "estimated",
					estimated: true,
					error: `${se.code}${se.status ? ` ${se.status}` : ""}: ${se.message}`,
				}),
			);
			await recordExtraRequests(requests, record, push, promptEstimate);
			if (format === "tool" && toolUnsupported(se)) {
				format = "json";
			} else if (
				se.code === "BlockedHostError" ||
				(se.status !== null &&
					se.status >= 400 &&
					se.status < 500 &&
					se.status !== 429)
			) {
				break;
			}
		}
		prev = callId;
	}
	return {
		data: null,
		calls,
		tokens: sumTokens(calls),
		error: lastError,
		mode: "live",
	};
}

/** Phòng thủ: nếu một lần gọi SDK lại phát sinh >1 request, vẫn ghi đủ từng request. */
async function recordExtraRequests(
	requests: number,
	record: (over: Partial<CallRecord>) => CallRecord,
	push: (c: CallRecord) => Promise<void>,
	estimate: number,
): Promise<void> {
	for (let i = 1; i < requests; i++) {
		await push(
			record({
				call_id: newCallId(),
				input_tokens: estimate,
				usage_source: "estimated",
				estimated: true,
				error: "unexpected_extra_request",
			}),
		);
	}
}

function sumTokens(calls: CallRecord[]): number {
	return calls.reduce((n, c) => n + c.input_tokens + c.output_tokens, 0);
}

/** Nút "Kiểm tra kết nối": một request rất nhỏ, cũng được ghi log như mọi lần gọi khác. */
export async function testConnection(
	ctx: CallContext,
	sink: CallSink,
	fetchImpl?: FetchLike,
): Promise<{ ok: boolean; error: SafeError | null; latency_ms: number }> {
	const r = await callStructured({
		ctx: { ...ctx, agent: "settings", purpose: "connection_test" },
		sink,
		system: 'Reply with the JSON {"ok":true}.',
		prompt: "ping",
		schema: z.object({ ok: z.boolean() }),
		toolName: "emit",
		toolDescription: "Return ok=true",
		maxOutputTokens: 20,
		retries: 1,
		mock: () => ({ ok: true }),
		fetchImpl,
	});
	const latency = r.calls.reduce((n, c) => n + c.latency_ms, 0);
	if (r.mode === "mock")
		return {
			ok: false,
			error: { status: null, code: "no_key", message: "Chưa nhập API Key" },
			latency_ms: 0,
		};
	return { ok: r.data !== null, error: r.error, latency_ms: latency };
}
