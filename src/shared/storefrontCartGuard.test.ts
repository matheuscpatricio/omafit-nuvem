import { afterEach, describe, expect, it, vi } from "vitest";
import {
	claimStorefrontCartAdd,
	releaseStorefrontCartAdd,
} from "./storefrontCartGuard";

describe("claimStorefrontCartAdd", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function useWindow() {
		const fake = {} as Window & {
			__omafitCartClaims?: Record<string, number>;
			__omafitCartInFlightUntil?: number;
		};
		vi.stubGlobal("window", fake);
		return fake;
	}

	it("allows one claim per request id and rejects duplicate or rapid double-click while in-flight", () => {
		useWindow();
		expect(claimStorefrontCartAdd("cart_1", 1_000)).toBe(true);
		expect(claimStorefrontCartAdd("cart_1", 1_100)).toBe(false);
		// Rapid double-click generating a new requestId before in-flight completes is also rejected
		expect(claimStorefrontCartAdd("cart_2", 1_100)).toBe(false);
		// Once completed, a new legitimate requestId is allowed while the old requestId stays blocked
		releaseStorefrontCartAdd();
		expect(claimStorefrontCartAdd("cart_1", 1_200)).toBe(false);
		expect(claimStorefrontCartAdd("cart_2", 1_200)).toBe(true);
	});

	it("releases a claim after the dedupe window", () => {
		useWindow();
		expect(claimStorefrontCartAdd("cart_1", 1_000)).toBe(true);
		expect(claimStorefrontCartAdd("cart_1", 12_000)).toBe(true);
	});
});
