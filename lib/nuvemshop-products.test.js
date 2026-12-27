import { describe, expect, it, vi } from "vitest";
import {
	getProductByHandle,
	getProductCategoryRefsById,
} from "./nuvemshop-products.js";

const session = {
	storeId: "123",
	store: { language: "pt", url: "loja.lojavirtualnuvem.com.br" },
};

function jsonResponse(body, ok = true, status = 200) {
	return {
		ok,
		status,
		json: async () => body,
	};
}

describe("nuvemshop-products category resolution", () => {
	it("resolves product categories directly by product_id using inline category objects even if /categories endpoint fails", async () => {
		const api = vi.fn(async (_session, path) => {
			if (path.startsWith("/products/99?")) {
				return jsonResponse({
					id: 99,
					handle: { pt: "bolsa-couro" },
					categories: [
						{
							id: 10,
							name: { pt: "Acessórios", es: "Accesorios" },
							handle: { pt: "acessorios", es: "accesorios" },
							parent: null,
							subcategories: [],
						},
					],
				});
			}
			if (path === "/products/99/categories") {
				return jsonResponse({ message: "Not Found" }, false, 404);
			}
			if (path.startsWith("/categories?")) {
				return jsonResponse([], true, 200);
			}
			return jsonResponse([], false, 404);
		});

		const refs = await getProductCategoryRefsById(session, api, "99");
		expect(refs.category_ids).toContain("10");
		expect(refs.category_handles).toContain("acessorios");
		expect(refs.category_tokens).toEqual(
			expect.arrayContaining(["10", "acessorios", "Acessórios", "Accesorios"]),
		);
	});

	it("matches localized and URL-encoded handles in getProductByHandle", async () => {
		const api = vi.fn(async (_session, path) => {
			if (path.startsWith("/categories?")) {
				return jsonResponse([
					{
						id: 10,
						name: { pt: "Acessórios" },
						handle: { pt: "acessorios" },
						parent: null,
						subcategories: [],
					},
				]);
			}
			if (path.startsWith("/products?published=true")) {
				return jsonResponse([
					{
						id: 77,
						handle: { pt: "colar-coracao", es: "collar-corazon" },
						name: { pt: "Colar Coração" },
						published: true,
						categories: [
							{
								id: 10,
								name: { pt: "Acessórios" },
								handle: { pt: "acessorios" },
							},
						],
						variants: [],
						images: [],
					},
				]);
			}
			return jsonResponse([], false, 404);
		});

		const product = await getProductByHandle(session, api, "collar-corazon/");
		expect(product?.id).toBe("77");
		expect(product?.category_tokens).toEqual(
			expect.arrayContaining(["10", "acessorios", "Acessórios"]),
		);
	});
});
