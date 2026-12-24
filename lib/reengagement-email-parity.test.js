import { describe, expect, it } from "vitest";
import { signWhatsappProxyRequest, verifyWhatsappProxyRequest } from "./whatsapp-proxy.js";
import { selectWhatsappCampaignCatalogProducts } from "./whatsapp-catalog-products.js";
import { createUnsubscribeToken, verifyUnsubscribeToken } from "./reengagement-crypto.js";

describe("verifyWhatsappProxyRequest", () => {
	it("accepts a valid HMAC-signed server-to-server request", () => {
		const secret = "test-secret-123";
		const bodyText = JSON.stringify({ collection_handles: ["camisetas"], limit: 10 });
		const now = 1700000000000;
		const { timestamp, signature } = signWhatsappProxyRequest({
			method: "POST",
			pathname: "/api/whatsapp/catalog-products",
			body: bodyText,
			timestamp: now,
			secret,
		});
		const res = verifyWhatsappProxyRequest({
			method: "POST",
			pathname: "/api/whatsapp/catalog-products",
			bodyText,
			headers: {
				"x-omafit-store-platform": "nuvemshop",
				"x-omafit-store-key": "nuvemshop/12345",
				"x-omafit-proxy-signature": signature,
				"x-omafit-proxy-timestamp": timestamp,
			},
			secret,
			now,
		});
		expect(res).toEqual({
			ok: true,
			store: { store_platform: "nuvemshop", store_key: "nuvemshop/12345" },
		});
	});

	it("rejects tampered signature or expired timestamp", () => {
		const secret = "test-secret-123";
		const now = 1700000000000;
		const { timestamp, signature } = signWhatsappProxyRequest({
			method: "POST",
			pathname: "/api/whatsapp/catalog-products",
			body: "{}",
			timestamp: now - 10 * 60 * 1000,
			secret,
		});
		const expired = verifyWhatsappProxyRequest({
			method: "POST",
			pathname: "/api/whatsapp/catalog-products",
			bodyText: "{}",
			headers: {
				"x-omafit-store-platform": "nuvemshop",
				"x-omafit-store-key": "nuvemshop/12345",
				"x-omafit-proxy-signature": signature,
				"x-omafit-proxy-timestamp": timestamp,
			},
			secret,
			now,
		});
		expect(expired.ok).toBe(false);
		expect(expired.status).toBe(401);
	});
});

describe("selectWhatsappCampaignCatalogProducts", () => {
	it("filters by collection handle, deduplicates, and returns Shopify-compatible shape", () => {
		const all = [
			{
				handle: "camiseta-basica",
				title: "Camiseta Básica",
				category_handles: ["camisetas"],
				images: ["https://cdn.example.com/1.jpg"],
			},
			{
				handle: "calca-jeans",
				title: "Calça Jeans",
				category_handles: ["calcas"],
				images: ["https://cdn.example.com/2.jpg"],
			},
			{
				handle: "sem-imagem",
				title: "Sem Imagem",
				category_handles: ["camisetas"],
				images: [],
			},
		];
		const out = selectWhatsappCampaignCatalogProducts(all, ["camisetas"], {
			storeUrl: "https://minhaloja.lojavirtualnuvem.com.br",
			limit: 10,
		});
		expect(out).toEqual([
			{
				handle: "camiseta-basica",
				title: "Camiseta Básica",
				imageUrl: "https://cdn.example.com/1.jpg",
				productUrl: "https://minhaloja.lojavirtualnuvem.com.br/produtos/camiseta-basica",
			},
		]);
	});
});

describe("unsubscribe token roundtrip", () => {
	it("signs and verifies a shop unsubscribe token and rejects tampering", () => {
		const secret = "unsub-secret";
		const token = createUnsubscribeToken(
			{ shopperId: "sh_1", emailHash: "h1", channel: "email", scope: "shop", shopDomain: "nuvemshop/99" },
			secret,
		);
		expect(verifyUnsubscribeToken(token, secret)).toEqual({
			shopperId: "sh_1",
			emailHash: "h1",
			channel: "email",
			scope: "shop",
			shopDomain: "nuvemshop/99",
		});
		expect(verifyUnsubscribeToken(`${token}x`, secret)).toBeNull();
	});
});
