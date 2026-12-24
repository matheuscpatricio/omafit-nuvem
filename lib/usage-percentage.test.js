import { describe, expect, it } from "vitest";
import { calculateUsagePercentage } from "./usage-percentage.js";

describe("calculateUsagePercentage", () => {
	it("returns 0% when used is 0", () => {
		expect(calculateUsagePercentage(0, 500, false)).toEqual({
			percentage: 0,
			percentageLabel: "0%",
			effectiveIncluded: 500,
		});
	});

	it("preserves one decimal place below 1% (1/500 => 0.2%)", () => {
		expect(calculateUsagePercentage(1, 500, false)).toEqual({
			percentage: 0.2,
			percentageLabel: "0.2%",
			effectiveIncluded: 500,
		});
	});

	it("rounds label to integer at or above 1% and caps at 100%", () => {
		expect(calculateUsagePercentage(25, 50, true)).toEqual({
			percentage: 50,
			percentageLabel: "50%",
			effectiveIncluded: 50,
		});
		expect(calculateUsagePercentage(600, 500, false)).toEqual({
			percentage: 100,
			percentageLabel: "100%",
			effectiveIncluded: 500,
		});
	});

	it("defaults ondemand included quota to 50 when imagesIncluded is 0", () => {
		expect(calculateUsagePercentage(5, 0, true)).toEqual({
			percentage: 10,
			percentageLabel: "10%",
			effectiveIncluded: 50,
		});
	});
});
