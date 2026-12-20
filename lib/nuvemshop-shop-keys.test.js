import { describe, expect, it } from "vitest";
import { resolveCatalogStoreId, storeIdFromNuvemshopShopKey } from "./nuvemshop-shop-keys.js";

describe("resolveCatalogStoreId", () => {
	it("le o id da chave nuvemshop/{id}", () => {
		expect(storeIdFromNuvemshopShopKey("nuvemshop/6994912")).toBe("6994912");
		expect(storeIdFromNuvemshopShopKey("loja.lojavirtualnuvem.com.br")).toBe("");
	});

	it("recusa store_id diferente do dominio assinado", () => {
		expect(resolveCatalogStoreId("nuvemshop/15", "99")).toEqual({ ok: false, storeId: "15" });
		expect(resolveCatalogStoreId("nuvemshop/15", "")).toEqual({ ok: true, storeId: "15" });
		expect(resolveCatalogStoreId("nuvemshop/15", "15")).toEqual({ ok: true, storeId: "15" });
	});
});
