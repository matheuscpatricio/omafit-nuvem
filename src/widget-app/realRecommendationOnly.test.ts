import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("./TryOnWidget.tsx", import.meta.url), "utf8");

describe("provisional/default size never counts as a cart recommendation (Nuvemshop widget)", () => {
	it("main add-to-cart and suggested cards decide from the recommender mode only", () => {
		const uses = src.match(/recommendationMode: [^,\n]+/g) || [];
		expect(uses.length).toBeGreaterThanOrEqual(2);
		for (const u of uses)
			expect(u).toBe(
				"recommendationMode: sizeRecommendationRef.current?.mode || null",
			);
		expect(src).not.toMatch(
			/recommendationMode: \(?(calculatedSize|recommendedSize)/,
		);
	});

	it('has no "M" fallback for the algorithm size', () => {
		expect(src).not.toMatch(/\|\| ['"]M['"]|\?\? ['"]M['"]/);
	});

	it("stored try-on cart lines are only kept for a high-confidence recommendation", () => {
		const a = src.indexOf("const algoSize = String(");
		expect(a).toBeGreaterThan(-1);
		const block = src.slice(a, a + 300);
		expect(block).toContain("sizeRecommendationRef.current?.highConfidence");
		expect(block).not.toMatch(/['"]M['"]/);
	});
});
