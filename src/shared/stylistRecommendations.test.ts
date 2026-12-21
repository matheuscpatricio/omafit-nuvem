import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	classifyFormality,
	classifyGarmentSlot,
	normalizeStyleIntent,
	rankNuvemCatalogCandidates,
} from "../../lib/widget-catalog-search.js";

const SAMPLE_CATALOG = [
	{
		handle: "camiseta-preta-basica",
		title: "Camiseta Preta Básica",
		tags: ["casual", "masculino"],
		published: true,
		images: [{ src: "https://cdn.example/tee.jpg" }],
	},
	{
		handle: "calca-alfaiataria-cinza",
		title: "Calça Alfaiataria Cinza Masculina",
		tags: ["alfaiataria", "social", "masculino"],
		published: true,
		images: [{ src: "https://cdn.example/trouser.jpg" }],
	},
	{
		handle: "blazer-azul-marinho",
		title: "Blazer Estruturado Azul Marinho",
		tags: ["social", "formal", "masculino"],
		published: true,
		images: [{ src: "https://cdn.example/blazer.jpg" }],
	},
	{
		handle: "calca-jeans-reta",
		title: "Calça Jeans Reta Azul",
		tags: ["jeans", "casual", "unissex"],
		published: true,
		images: [{ src: "https://cdn.example/jeans.jpg" }],
	},
	{
		handle: "bermuda-moletom-cinza",
		title: "Bermuda Moletom Cinza",
		tags: ["moletom", "casual", "masculino"],
		published: true,
		images: [{ src: "https://cdn.example/shorts.jpg" }],
	},
	{
		handle: "saia-midi-cetim",
		title: "Saia Midi Cetim Feminina",
		tags: ["feminino", "social"],
		published: true,
		images: [{ src: "https://cdn.example/skirt.jpg" }],
	},
	{
		handle: "tenis-branco-couro",
		title: "Tênis Branco Couro",
		tags: ["calcado", "casual"],
		published: true,
		images: [{ src: "https://cdn.example/sneaker.jpg" }],
	},
	{
		handle: "camisa-social-branca",
		title: "Camisa Social Branca Masculina",
		tags: ["social", "formal", "masculino"],
		published: true,
		images: [{ src: "https://cdn.example/shirt.jpg" }],
	},
	{
		handle: "moletom-canguru-preto",
		title: "Moletom Canguru Preto",
		tags: ["moletom", "streetwear", "unissex"],
		published: true,
		images: [{ src: "https://cdn.example/hoodie.jpg" }],
	},
];

describe("Nuvemshop stylist recommendations", () => {
	it("classifies garment slots and rejects non-garments", () => {
		expect(classifyGarmentSlot({ title: "Camiseta Preta" })).toBe("top");
		expect(classifyGarmentSlot({ title: "Calça Jeans" })).toBe("bottom");
		expect(classifyGarmentSlot({ title: "Blazer Estruturado" })).toBe("outerwear");
		expect(classifyGarmentSlot({ title: "Vestido Midi" })).toBe("one-piece");
		expect(classifyGarmentSlot({ title: "Tênis Branco" })).toBe("non-garment");
	});

	it("recommends complementary pieces for a top while respecting gender and dropping non-garments", () => {
		const res = rankNuvemCatalogCandidates(SAMPLE_CATALOG, {
			product_name: "Camiseta Preta Básica",
			collection_type: "upper",
			exclude_handle: "camiseta-preta-basica",
			effective_search_gender: "male",
		});
		const handles = res.candidates.map((c) => c.handle);
		expect(handles).not.toContain("camiseta-preta-basica");
		expect(handles).not.toContain("camisa-social-branca");
		expect(handles).not.toContain("moletom-canguru-preto");
		expect(handles).not.toContain("saia-midi-cetim");
		expect(handles).not.toContain("tenis-branco-couro");
		expect(handles).toContain("calca-alfaiataria-cinza");
		expect(handles).toContain("blazer-azul-marinho");
		expect(handles).toContain("calca-jeans-reta");
	});

	it("style_intent=more_formal returns only formal complementary pieces with zero casual leakage", () => {
		const res = rankNuvemCatalogCandidates(SAMPLE_CATALOG, {
			product_name: "Camiseta Preta Básica",
			collection_type: "upper",
			exclude_handle: "camiseta-preta-basica",
			effective_search_gender: "male",
			style_intent: "more_formal",
		});
		const handles = res.candidates.map((c) => c.handle);
		expect(res.style_match_status).toBe("exact");
		expect(handles).toContain("calca-alfaiataria-cinza");
		expect(handles).toContain("blazer-azul-marinho");
		expect(handles).not.toContain("bermuda-moletom-cinza");
		expect(handles).not.toContain("calca-jeans-reta");
	});

	it("style_intent=more_casual returns only casual complementary pieces with zero formal leakage", () => {
		const res = rankNuvemCatalogCandidates(SAMPLE_CATALOG, {
			product_name: "Camisa Social Branca",
			collection_type: "upper",
			exclude_handle: "camisa-social-branca",
			effective_search_gender: "male",
			style_intent: "more_casual",
		});
		const handles = res.candidates.map((c) => c.handle);
		expect(res.style_match_status).toBe("exact");
		expect(handles).toContain("calca-jeans-reta");
		expect(handles).toContain("bermuda-moletom-cinza");
		expect(handles).not.toContain("calca-alfaiataria-cinza");
		expect(handles).not.toContain("blazer-azul-marinho");
	});

	it("style_intent=other_style excludes previously suggested handles", () => {
		const res = rankNuvemCatalogCandidates(SAMPLE_CATALOG, {
			product_name: "Camiseta Preta Básica",
			collection_type: "upper",
			exclude_handle: "camiseta-preta-basica",
			exclude_handles: "calca-jeans-reta,bermuda-moletom-cinza",
			effective_search_gender: "male",
			style_intent: "other_style",
		});
		const handles = res.candidates.map((c) => c.handle);
		expect(handles).not.toContain("calca-jeans-reta");
		expect(handles).not.toContain("bermuda-moletom-cinza");
		expect(handles.length).toBeGreaterThan(0);
	});

	it("returns honest no_match when catalog has no formal pieces for more_formal", () => {
		const casualOnly = [
			{
				handle: "bermuda-moletom-cinza",
				title: "Bermuda Moletom Cinza",
				tags: ["moletom", "casual"],
				published: true,
				images: [{ src: "https://cdn.example/shorts.jpg" }],
			},
			{
				handle: "calca-jeans-reta",
				title: "Calça Jeans Reta",
				tags: ["jeans", "casual"],
				published: true,
				images: [{ src: "https://cdn.example/jeans.jpg" }],
			},
		];
		const res = rankNuvemCatalogCandidates(casualOnly, {
			product_name: "Camiseta Preta Básica",
			collection_type: "upper",
			style_intent: "more_formal",
		});
		expect(res.style_match_status).toBe("no_match");
		expect(res.candidates).toEqual([]);
	});

	it("removes blind candidate_products.slice(0, 3) fallback and wires styleIntent in TryOnWidget.tsx", () => {
		const src = readFileSync(
			resolve(process.cwd(), "src/widget-app/TryOnWidget.tsx"),
			"utf8",
		);
		expect(src).not.toContain("candidate_products.slice(0, 3)");
		expect(src).toContain("styleIntent: 'more_formal'");
		expect(src).toContain("styleIntent: 'other_style'");
		expect(src).toContain("styleIntent: 'more_casual'");
		expect(normalizeStyleIntent("", "Quero um look mais formal")).toBe("more_formal");
		expect(classifyFormality({ title: "Blazer Estruturado" })).toBe("formal");
	});

	it("excludes plain button-up camisa from more_casual and keeps sweater as closest_available", () => {
		const structuredCatalog = [
			{
				handle: "sueter-preto",
				title: "Suéter Preto",
				tags: ["masculino"],
				published: true,
				images: [{ src: "https://cdn.example/sweater.jpg" }],
			},
			{
				handle: "camisa-maroni-preta",
				title: "Camisa Maroni Preta",
				tags: ["masculino"],
				published: true,
				images: [{ src: "https://cdn.example/shirt.jpg" }],
			},
		];
		expect(classifyFormality(structuredCatalog[1])).toBe("formal");
		expect(classifyFormality(structuredCatalog[0])).toBe("neutral");
		const res = rankNuvemCatalogCandidates(structuredCatalog, {
			product_name: "Sobretudo Maroni Preto",
			collection_type: "outerwear",
			effective_search_gender: "male",
			style_intent: "more_casual",
		});
		const handles = res.candidates.map((c) => c.handle);
		expect(res.style_match_status).toBe("closest_available");
		expect(handles).toContain("sueter-preto");
		expect(handles).not.toContain("camisa-maroni-preta");
	});
});
