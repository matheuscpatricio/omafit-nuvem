import { describe, expect, it } from "vitest";
import { applyCartCountToDom, countCartItems } from "./nuvemshopCartCount";

describe("nuvemshopCartCount", () => {
	it("sums quantities from the /cart/update/ response", () => {
		expect(
			countCartItems({
				cart: { products: [{ quantity: 1 }, { quantity: "2" }] },
			}),
		).toBe(3);
		expect(countCartItems({ products: [] })).toBe(0);
		expect(countCartItems({ cart: { items: [{ quantity: 1 }] } })).toBe(1);
		expect(countCartItems(null)).toBeNull();
		expect(countCartItems({ ok: true })).toBeNull();
	});

	it("updates the theme cart count elements and ignores missing ones", () => {
		const nodes = [{ textContent: "0", classList: { remove() {} } }];
		const doc = {
			querySelectorAll: (selector: string) =>
				selector === ".js-cart-widget-amount" ? nodes : [],
		} as unknown as Document;
		expect(applyCartCountToDom(doc, 1)).toBe(1);
		expect(nodes[0].textContent).toBe("1");
		const emptyDoc = { querySelectorAll: () => [] } as unknown as Document;
		expect(applyCartCountToDom(emptyDoc, 2)).toBe(0);
	});
});
