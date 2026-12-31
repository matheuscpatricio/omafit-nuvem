import { describe, expect, it } from "vitest";
import { resolveLegacyVariantId } from "./legacyVariantId";

function makeDoc(values: Record<string, { value?: string; attr?: string }>): Pick<Document, "querySelector"> {
	return {
		querySelector(selector: string) {
			const entry = values[selector];
			if (!entry) return null;
			return {
				value: entry.value ?? "",
				getAttribute: () => entry.attr ?? null,
			} as unknown as Element;
		},
	};
}

describe("resolveLegacyVariantId", () => {
	it("returns empty string when input[name=add_to_cart] only holds product_id (e.g. Morelia theme)", () => {
		const doc = makeDoc({
			'input[name="add_to_cart"]': { value: "333528924" },
		});
		expect(resolveLegacyVariantId(doc, { LS: { product: { id: 333528924 } } }, "333528924")).toBe("");
	});

	it("prefers explicit LS.variants[0].id over add_to_cart when distinct from product_id", () => {
		const doc = makeDoc({
			'input[name="add_to_cart"]': { value: "333528924" },
		});
		expect(
			resolveLegacyVariantId(
				doc,
				{ LS: { product: { id: 333528924 }, variants: [{ id: 987654321 }] } },
				"333528924",
			),
		).toBe("987654321");
	});

	it("prefers input[name=variant_id] when present and distinct from product_id", () => {
		const doc = makeDoc({
			'input[name="variant_id"]': { value: "555111" },
			'input[name="add_to_cart"]': { value: "333528924" },
		});
		expect(resolveLegacyVariantId(doc, {}, "333528924")).toBe("555111");
	});
});
