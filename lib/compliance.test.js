import { describe, expect, it } from "vitest";
import { handleCustomerRedact, handleStoreRedact } from "./compliance.js";

describe("handleStoreRedact", () => {
	it("apaga dados da loja Nuvemshop e nao mexe em dominio Shopify", async () => {
		const queries = [];
		await handleStoreRedact({
			storeId: "15",
			shopKey: "nuvemshop/15",
			storeUrl: "loja.lojavirtualnuvem.com.br",
			supabaseRequest: async () => null,
			supabaseDelete: async (query) => {
				queries.push(query);
			},
			deleteSession: () => {},
			deleteNuvemshopCredential: async () => {},
		});
		expect(queries.some((query) => query.startsWith("nuvemshop_stores?"))).toBe(true);
		expect(queries.some((query) => query.includes("order_analytics_omafit"))).toBe(true);
		expect(queries.some((query) => query.includes("shopify_shops?shop_domain=eq.nuvemshop%2F15"))).toBe(
			true,
		);
		expect(queries.some((query) => query.includes("myshopify"))).toBe(false);
	});
});

describe("handleCustomerRedact", () => {
	it("apaga medicoes do cliente e pedidos indicados", async () => {
		const queries = [];
		await handleCustomerRedact({
			shopKey: "nuvemshop/15",
			customerId: 9,
			orderIds: [213],
			supabaseDelete: async (query) => {
				queries.push(query);
			},
		});
		expect(queries.some((query) => query.includes("customer_id=eq.9"))).toBe(true);
		expect(queries.some((query) => query.includes("order_id=eq.213"))).toBe(true);
	});
});
