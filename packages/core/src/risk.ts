// Phân tầng rủi ro và ma trận rủi ro × độ chắc (ARCHITECTURE §2.1, §3.3).

export type RiskTier = "read" | "draft" | "commit" | "financial";
export type Certainty = "certain" | "guessed" | "unclear";
export type Policy =
	| "auto"
	| "auto_with_assumption"
	| "confirm"
	| "confirm_flag_guesses"
	| "ask_first"
	| "blocked";

export const ACTION_TIERS: Record<string, RiskTier> = {
	understand: "read",
	update_brief: "read",
	search: "read",
	rank: "read",
	compare: "read",
	distance: "read",
	new_since_last: "read",
	slots: "read",
	select: "read",
	ask: "read",
	respond: "read",
	draft_msg: "draft",
	book_viewing: "commit",
	send_msg: "commit",
	negotiate_offer: "commit",
	deposit: "financial",
	sign_contract: "financial",
};

export function tierOf(action: string): RiskTier {
	// Hành động lạ: coi là rủi ro cao nhất cho an toàn.
	return ACTION_TIERS[action] ?? "financial";
}

export function policyFor(tier: RiskTier, certainty: Certainty): Policy {
	if (tier === "financial") return "blocked";
	if (tier === "commit") {
		if (certainty === "certain") return "confirm";
		if (certainty === "guessed") return "confirm_flag_guesses";
		return "ask_first";
	}
	return certainty === "certain" ? "auto" : "auto_with_assumption";
}

export function requiresConfirmation(action: string): boolean {
	const t = tierOf(action);
	return t === "commit" || t === "financial";
}
