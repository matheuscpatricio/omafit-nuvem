import { describe, expect, it } from "vitest";
import {
	breadcrumbHandleFromHref,
	expandExcludedCategorySet,
	expandProductCategoryTokens,
	isCategoryExcluded,
	normalizeCategorySlug,
} from "./category-exclusion.js";

const tree = [
	{
		id: 10,
		handle: "acessorios",
		title: "Acessórios",
		parent: null,
		subcategories: [11, 12],
	},
	{ id: 11, handle: "bolsas", title: "Bolsas", parent: 10 },
	{ id: 12, handle: "cintos", title: "Cintos", parent: 10 },
	{ id: 20, handle: "sueteres", title: "Suéteres", parent: null },
	{
		id: 30,
		handle: "acessorios-de-verao",
		title: "Acessórios de Verão",
		parent: 10,
	},
];

describe("category exclusion tree", () => {
	it("matches names with accents, mixed case, and multi-word slugs", () => {
		expect(isCategoryExcluded(["acessorios"], ["Acessórios"])).toBe(true);
		expect(isCategoryExcluded(["ACESSÓRIOS"], ["acessorios"])).toBe(true);
		expect(isCategoryExcluded(["Suéteres"], ["sueteres"])).toBe(true);
		expect(
			isCategoryExcluded(["acessorios-de-verao"], ["Acessórios de Verão"]),
		).toBe(true);
		expect(
			isCategoryExcluded(["Acessórios de Verão"], ["acessorios-de-verao"]),
		).toBe(true);
		expect(normalizeCategorySlug("Acessórios de Verão")).toBe(
			"acessorios-de-verao",
		);
		expect(isCategoryExcluded(["sueteres"], ["acessorios"])).toBe(false);
	});

	it("expands an excluded parent to subcategory ids and handles", () => {
		const excluded = expandExcludedCategorySet(["10"], tree);
		expect(excluded).toEqual(
			expect.arrayContaining([
				"10",
				"acessorios",
				"Acessórios",
				"11",
				"bolsas",
				"12",
				"cintos",
				"30",
				"acessorios-de-verao",
			]),
		);
		expect(isCategoryExcluded(["11"], excluded)).toBe(true);
		expect(isCategoryExcluded(["bolsas"], excluded)).toBe(true);
		expect(isCategoryExcluded(["sueteres"], excluded)).toBe(false);
	});

	it("expands a product leaf with its parent category", () => {
		const tokens = expandProductCategoryTokens(["11"], tree);
		expect(isCategoryExcluded(tokens, ["acessorios"])).toBe(true);
		expect(isCategoryExcluded(tokens, ["Acessórios"])).toBe(true);
		expect(isCategoryExcluded(tokens, ["sueteres"])).toBe(false);
	});

	it("reads multilingual category objects instead of stringifying them", () => {
		const multiCat = {
			id: 10,
			handle: { pt: "acessorios", es: "accesorios" },
			name: { pt: "Acessórios", es: "Accesorios", en: "Accessories" },
		};
		expect(isCategoryExcluded([multiCat], ["10"])).toBe(true);
		expect(isCategoryExcluded([multiCat], ["Acessórios"])).toBe(true);
		expect(isCategoryExcluded([multiCat], ["Accesorios"])).toBe(true);
		expect(isCategoryExcluded([multiCat], ["accessories"])).toBe(true);
	});

	it("reads Morelia breadcrumb hrefs including nested categories and ignores product/nav noise", () => {
		expect(breadcrumbHandleFromHref("/acessorios/")).toBe("acessorios");
		expect(breadcrumbHandleFromHref("/acessorios/bolsas/")).toBe("bolsas");
		expect(
			breadcrumbHandleFromHref(
				"https://loja.lojavirtualnuvem.com.br/sueteres/",
			),
		).toBe("sueteres");
		expect(breadcrumbHandleFromHref("/categorias/acessorios/")).toBe(
			"acessorios",
		);
		expect(breadcrumbHandleFromHref("/produtos/sueter-preto-de-la/")).toBe("");
		expect(breadcrumbHandleFromHref("/contato/")).toBe("");
		expect(breadcrumbHandleFromHref("/")).toBe("");
	});
});
