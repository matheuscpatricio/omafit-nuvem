import { describe, expect, it } from "vitest";
import { consumeOAuthState, pruneOAuthStates } from "./oauth-state.js";

describe("consumeOAuthState", () => {
	const now = 1_700_000_000_000;

	it("exige state e consome um valor valido uma unica vez", () => {
		const states = { abc: { createdAt: now - 1000 } };
		expect(consumeOAuthState(states, "", now).reason).toBe("missing");
		const first = consumeOAuthState(states, "abc", now);
		expect(first.ok).toBe(true);
		expect(first.states.abc).toBeUndefined();
		expect(consumeOAuthState(first.states, "abc", now).reason).toBe("invalid_or_expired");
	});

	it("rejeita state expirado", () => {
		const states = { old: { createdAt: now - 16 * 60 * 1000 } };
		expect(pruneOAuthStates(states, now).old).toBeUndefined();
		expect(consumeOAuthState(states, "old", now).ok).toBe(false);
	});
});
