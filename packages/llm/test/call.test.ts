import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
	BlockedHostError,
	type CallContext,
	callStructured,
	clearKey,
	guardedFetch,
	memorySink,
	publicConfig,
	redact,
	safeError,
	setModelConfig,
	testConnection,
} from "../src";
import { _resetKeyStore } from "../src/keystore";

const KEY = "sk-test-SECRET-1234567890abcd";
const BASE = "https://api.example.com/v1";
const ctx: CallContext = {
	runId: "run-1",
	taskId: "T1",
	turn: 1,
	agent: "nlu",
	subtaskId: "S1",
	purpose: "understand",
};
const Schema = z.object({ intent: z.string(), steps: z.array(z.string()) });
const good = { intent: "search", steps: ["search", "rank:3"] };

type Seen = { url: string; auth: string | null; body: Record<string, unknown> };

function completion(opts: {
	tool?: unknown;
	text?: string;
	usage?: Record<string, unknown> | null;
}) {
	const message =
		opts.tool !== undefined
			? {
					role: "assistant",
					content: null,
					tool_calls: [
						{
							id: "call_1",
							type: "function",
							function: {
								name: "emit_nlu",
								arguments: JSON.stringify(opts.tool),
							},
						},
					],
				}
			: { role: "assistant", content: opts.text ?? "" };
	return {
		id: "x",
		object: "chat.completion",
		created: 1,
		model: "m",
		choices: [
			{
				index: 0,
				message,
				finish_reason: opts.tool !== undefined ? "tool_calls" : "stop",
			},
		],
		...(opts.usage === null
			? {}
			: {
					usage: opts.usage ?? {
						prompt_tokens: 120,
						completion_tokens: 30,
						total_tokens: 150,
						prompt_tokens_details: { cached_tokens: 20 },
					},
				}),
	};
}

function fakeFetch(responses: (Response | (() => Response))[]) {
	const seen: Seen[] = [];
	const impl = async (input: string | URL | Request, init?: RequestInit) => {
		const url =
			typeof input === "string" || input instanceof URL
				? input.toString()
				: input.url;
		const headers = new Headers(init?.headers);
		seen.push({
			url,
			auth: headers.get("authorization"),
			body: JSON.parse(String(init?.body ?? "{}")),
		});
		const r = responses.shift();
		if (!r) throw new Error("no more fake responses");
		return typeof r === "function" ? r() : r;
	};
	return { impl, seen };
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const req = (
	sink: ReturnType<typeof memorySink>,
	fetchImpl: ReturnType<typeof fakeFetch>["impl"],
) => ({
	ctx,
	sink,
	system: "sys",
	prompt: "Tìm căn 2PN Bình Thạnh",
	schema: Schema,
	toolName: "emit_nlu",
	toolDescription: "emit",
	maxOutputTokens: 250,
	mock: () => ({ intent: "mock", steps: [] }),
	fetchImpl,
});

beforeEach(() => {
	_resetKeyStore();
});

describe("key store", () => {
	it("never exposes the key, only a masked form", () => {
		const pub = setModelConfig({
			baseURL: `${BASE}/`,
			model: "gpt-x",
			apiKey: KEY,
		});
		expect(pub).toMatchObject({
			baseURL: BASE,
			host: "api.example.com",
			hasKey: true,
			keyMasked: "****abcd",
			mode: "live",
		});
		expect(JSON.stringify(pub)).not.toContain(KEY);
	});

	it("clearKey switches to mock mode", () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		expect(clearKey()).toMatchObject({
			hasKey: false,
			keyMasked: null,
			mode: "mock",
		});
	});

	it("keeps the old key only when the base URL is unchanged", () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		expect(setModelConfig({ baseURL: BASE, model: "m2" }).hasKey).toBe(true);
		expect(
			setModelConfig({ baseURL: "https://other.example.com/v1", model: "m2" })
				.hasKey,
		).toBe(false);
	});

	it("rejects base URLs with credentials or odd protocols", () => {
		expect(() =>
			setModelConfig({ baseURL: "ftp://x", model: "m", apiKey: KEY }),
		).toThrow();
		expect(() =>
			setModelConfig({ baseURL: "https://u:p@x.com", model: "m", apiKey: KEY }),
		).toThrow();
	});
});

describe("guardedFetch", () => {
	it("blocks any host other than the configured base URL", async () => {
		const { impl, seen } = fakeFetch([json({})]);
		const f = guardedFetch(BASE, impl);
		await expect(
			f("https://evil.example.com/v1/chat/completions"),
		).rejects.toBeInstanceOf(BlockedHostError);
		await expect(
			f("https://api.example.com/other/path"),
		).rejects.toBeInstanceOf(BlockedHostError);
		expect(seen).toHaveLength(0);
		await f(`${BASE}/chat/completions`);
		expect(seen).toHaveLength(1);
	});
});

describe("callStructured", () => {
	it("tool mode: one request, one record, provider usage incl. cached tokens", async () => {
		setModelConfig({ baseURL: BASE, model: "gpt-x", apiKey: KEY });
		const sink = memorySink();
		const { impl, seen } = fakeFetch([json(completion({ tool: good }))]);
		const r = await callStructured(req(sink, impl));

		expect(r.data).toEqual(good);
		expect(seen).toHaveLength(1);
		expect(seen[0]?.url).toBe(`${BASE}/chat/completions`);
		expect(seen[0]?.auth).toBe(`Bearer ${KEY}`);
		expect(seen[0]?.body.tool_choice).toEqual({
			type: "function",
			function: { name: "emit_nlu" },
		});
		expect(
			seen[0]?.body.max_tokens ?? seen[0]?.body.max_completion_tokens,
		).toBe(250);

		expect(sink.calls).toHaveLength(1);
		expect(sink.calls[0]).toMatchObject({
			run_id: "run-1",
			task_id: "T1",
			turn: 1,
			agent: "nlu",
			subtask_id: "S1",
			purpose: "understand",
			input_tokens: 120,
			cached_input_tokens: 20,
			output_tokens: 30,
			usage_source: "provider",
			retry_of: null,
			provider_host: "api.example.com",
			mode: "live",
			request_format: "tool",
		});
		expect(r.tokens).toBe(150);
	});

	it("schema mismatch → retry, both requests logged, retry_of links them", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl, seen } = fakeFetch([
			json(completion({ tool: { intent: 1 } })),
			json(completion({ tool: good })),
		]);
		const r = await callStructured(req(sink, impl));
		expect(r.data).toEqual(good);
		expect(seen).toHaveLength(2);
		expect(sink.calls).toHaveLength(2);
		expect(sink.calls[0]?.error).toBe("schema_mismatch");
		expect(sink.calls[1]?.retry_of).toBe(sink.calls[0]?.call_id);
		expect(r.tokens).toBe(300);
	});

	it("falls back to JSON mode when the model does not support tools", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl, seen } = fakeFetch([
			json({ error: { message: "this model does not support tools" } }, 400),
			json(completion({ text: `Here: ${JSON.stringify(good)}` })),
		]);
		const r = await callStructured(req(sink, impl));
		expect(r.data).toEqual(good);
		expect(seen[1]?.body.tools).toBeUndefined();
		expect(sink.calls.map((c) => c.request_format)).toEqual(["tool", "json"]);
		expect(sink.calls[1]?.retry_of).toBe(sink.calls[0]?.call_id);
	});

	it("marks usage as estimated when the provider sends none", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl } = fakeFetch([json(completion({ tool: good, usage: null }))]);
		await callStructured(req(sink, impl));
		expect(sink.calls[0]).toMatchObject({
			usage_source: "estimated",
			estimated: true,
		});
		expect(sink.calls[0]?.input_tokens).toBeGreaterThan(0);
	});

	it("errors never leak the key, and 401 is not retried", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl, seen } = fakeFetch([
			json(
				{
					error: {
						message: `Incorrect API key provided: ${KEY}. Authorization: Bearer ${KEY}`,
					},
				},
				401,
			),
		]);
		const r = await callStructured(req(sink, impl));
		expect(r.data).toBeNull();
		expect(seen).toHaveLength(1);
		expect(sink.calls).toHaveLength(1);
		expect(JSON.stringify(r)).not.toContain(KEY);
		expect(JSON.stringify(sink.calls)).not.toContain(KEY);
		expect(JSON.stringify(sink.calls)).not.toMatch(/SECRET/);
	});

	it("network errors are retried once and every attempt is logged", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl } = fakeFetch([
			() => {
				throw new TypeError("fetch failed");
			},
			json(completion({ tool: good })),
		]);
		const r = await callStructured(req(sink, impl));
		expect(r.data).toEqual(good);
		expect(sink.calls).toHaveLength(2);
	});

	it("refuses to call when the prompt is over the input budget", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl, seen } = fakeFetch([]);
		const r = await callStructured({ ...req(sink, impl), maxInputTokens: 5 });
		expect(r.error?.code).toBe("input_over_budget");
		expect(seen).toHaveLength(0);
		expect(sink.calls).toHaveLength(0);
	});

	it("mock mode without a key: no request, one zero-token mock record", async () => {
		const sink = memorySink();
		const { impl, seen } = fakeFetch([]);
		const r = await callStructured(req(sink, impl));
		expect(r).toMatchObject({
			mode: "mock",
			data: { intent: "mock", steps: [] },
			tokens: 0,
		});
		expect(seen).toHaveLength(0);
		expect(sink.calls[0]).toMatchObject({
			usage_source: "mock",
			input_tokens: 0,
			output_tokens: 0,
			mode: "mock",
		});
	});
});

describe("testConnection", () => {
	it("is logged like any other call", async () => {
		setModelConfig({ baseURL: BASE, model: "m", apiKey: KEY });
		const sink = memorySink();
		const { impl } = fakeFetch([
			json({
				...completion({ text: "" }),
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: "c",
									type: "function",
									function: { name: "emit", arguments: '{"ok":true}' },
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			}),
		]);
		const r = await testConnection(ctx, sink, impl);
		expect(r.ok).toBe(true);
		expect(sink.calls[0]).toMatchObject({
			agent: "settings",
			purpose: "connection_test",
		});
	});

	it("reports no key without calling anything", async () => {
		expect((await testConnection(ctx, memorySink())).error?.code).toBe(
			"no_key",
		);
		expect(publicConfig().mode).toBe("mock");
	});
});

describe("redact", () => {
	it("removes keys, bearer tokens and phone numbers", () => {
		const s = redact(
			`key=${KEY} Authorization: Bearer abcdefghijkl call 0901234567`,
			[KEY],
		);
		expect(s).not.toContain(KEY);
		expect(s).not.toContain("abcdefghijkl");
		expect(s).toContain("090****567");
	});
	it("safeError keeps only status, code and a short redacted message", () => {
		const e = Object.assign(new Error(`bad ${KEY}`), {
			statusCode: 401,
			requestBodyValues: { secret: KEY },
		});
		const s = safeError(e, [KEY]);
		expect(s).toEqual({
			status: 401,
			code: "Error",
			message: "bad [REDACTED]",
		});
	});
});
