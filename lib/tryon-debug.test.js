import { describe, expect, it } from "vitest";
import { shouldExposeTryonDebug, withOptionalTryonDebug } from "./tryon-debug.js";

describe("tryon debug exposure", () => {
	it("omite o diagnostico interno por padrao", () => {
		expect(shouldExposeTryonDebug({})).toBe(false);
		expect(withOptionalTryonDebug({ error: "falhou" }, { plan: "growth" }, {})).toEqual({
			error: "falhou",
		});
	});

	it("inclui o diagnostico so com a flag explicita", () => {
		expect(shouldExposeTryonDebug({ OMAFIT_TRYON_DEBUG: "1" })).toBe(true);
		expect(
			withOptionalTryonDebug({ error: "falhou" }, { plan: "growth" }, { OMAFIT_TRYON_DEBUG: "1" }),
		).toEqual({
			error: "falhou",
			debug: { plan: "growth" },
		});
	});
});
