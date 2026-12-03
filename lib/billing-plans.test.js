import { describe, expect, it } from "vitest";
import {
	getPlanCatalogForStore,
	getPlanDefinition,
	getSellablePlanCatalog,
	isPaidSellablePlan,
	normalizePlanId,
} from "./billing-plans.js";

describe("billing plans aligned with Shopify", () => {
	it("sells Growth, Pro, Scale and Enterprise at the Shopify prices", () => {
		const plans = getSellablePlanCatalog(1);
		expect(plans.map((plan) => [plan.id, plan.monthlyPriceUsd, plan.imagesIncluded, plan.usdPricePerExtraImage, plan.trialDays])).toEqual([
			["growth", 99, 1000, 0.12, 14],
			["pro", 399, 5000, 0.08, 14],
			["scale", 999, 15000, 0.04, 14],
			["enterprise", 2499, 2_000_000, 0, 0],
		]);
		expect(plans.find((plan) => plan.id === "growth")?.annualPriceUsd).toBe(999);
		expect(plans.find((plan) => plan.id === "enterprise")?.unlimitedTryOn).toBe(true);
		expect(plans.some((plan) => plan.id === "ondemand")).toBe(false);
	});

	it("keeps On-demand only as a legacy plan for stores already on it", () => {
		expect(normalizePlanId("starter")).toBe("ondemand");
		expect(normalizePlanId("scale")).toBe("scale");
		const legacy = getPlanDefinition("ondemand", 1);
		expect(legacy.imagesIncluded).toBe(50);
		expect(legacy.usdPricePerExtraImage).toBe(0.18);
		expect(legacy.sellable).toBe(false);
		const shown = getPlanCatalogForStore("ondemand", 1);
		expect(shown[0].id).toBe("ondemand");
		expect(shown.map((plan) => plan.id)).toEqual([
			"ondemand",
			"growth",
			"pro",
			"scale",
			"enterprise",
		]);
	});

	it("does not offer On-demand when the store is already on a paid plan", () => {
		expect(getPlanCatalogForStore("pro", 1).map((plan) => plan.id)).toEqual([
			"growth",
			"pro",
			"scale",
			"enterprise",
		]);
		expect(isPaidSellablePlan("scale")).toBe(true);
		expect(isPaidSellablePlan("ondemand")).toBe(false);
		expect(isPaidSellablePlan("enterprise")).toBe(true);
	});
});
