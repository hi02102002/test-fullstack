// fetch chỉ được đi tới đúng origin của baseURL giám khảo đã nhập, không theo redirect.

export class BlockedHostError extends Error {
	constructor(public readonly host: string) {
		super(`blocked request to non-configured host: ${host}`);
		this.name = "BlockedHostError";
	}
}

export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export function guardedFetch(
	baseURL: string,
	inner: FetchLike,
	onRequest?: () => void,
): FetchLike {
	const allowed = new URL(baseURL);
	return async (input, init) => {
		const url = new URL(
			typeof input === "string" || input instanceof URL
				? input.toString()
				: input.url,
		);
		if (
			url.origin !== allowed.origin ||
			!url.pathname.startsWith(allowed.pathname.replace(/\/+$/, ""))
		)
			throw new BlockedHostError(url.host);
		onRequest?.();
		return inner(input, { ...init, redirect: "error" });
	};
}
