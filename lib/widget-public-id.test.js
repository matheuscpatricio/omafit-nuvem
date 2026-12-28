import { describe, expect, it, vi } from "vitest";
import {
	buildTryonStatusUpstreamPath,
	enrichJsonWidgetPublicId,
	extractNuvemshopStoreId,
	isUsableWidgetPublicId,
	shouldBackfillWidgetKeyDomainAlias,
} from "./widget-public-id.js";

describe("widget-public-id helpers", () => {
	it("extracts Nuvemshop storeId from canonical shop_domain when store_id is absent", () => {
		expect(extractNuvemshopStoreId("", "nuvemshop/6994912")).toBe("6994912");
		expect(extractNuvemshopStoreId("6994912", "arrascaneta.lojavirtualnuvem.com.br")).toBe("6994912");
		expect(extractNuvemshopStoreId("", "arrascaneta.lojavirtualnuvem.com.br")).toBe("");
	});

	it("detects when widget_keys row needs nuvemshop/{storeId} domain alias backfill", () => {
		expect(
			shouldBackfillWidgetKeyDomainAlias(
				{
					public_id: "wgt_pub_81e53747f5f50619bc6be5c6",
					shop_domain: "arrascaneta.lojavirtualnuvem.com.br",
					domain: null,
				},
				"nuvemshop/6994912",
			),
		).toBe(true);

		expect(
			shouldBackfillWidgetKeyDomainAlias(
				{
					public_id: "wgt_pub_81e53747f5f50619bc6be5c6",
					shop_domain: "arrascaneta.lojavirtualnuvem.com.br",
					domain: "nuvemshop/6994912",
				},
				"nuvemshop/6994912",
			),
		).toBe(false);
	});

	it("enriches JSON validate-size/tryon payloads missing public_id using nuvemshop/{storeId}", async () => {
		const resolver = vi.fn().mockResolvedValue("wgt_pub_81e53747f5f50619bc6be5c6");
		const raw = Buffer.from(
			JSON.stringify({
				shop_domain: "nuvemshop/6994912",
				altura_cm: 175,
				peso_kg: 72,
			}),
		);
		const result = await enrichJsonWidgetPublicId(raw, resolver);
		expect(resolver).toHaveBeenCalledWith("6994912", "nuvemshop/6994912");
		expect(result.changed).toBe(true);
		expect(JSON.parse(result.body.toString("utf8")).public_id).toBe(
			"wgt_pub_81e53747f5f50619bc6be5c6",
		);
	});

	it("treats empty string and wgt_pub_default as unusable public_ids", () => {
		expect(isUsableWidgetPublicId("")).toBe(false);
		expect(isUsableWidgetPublicId("wgt_pub_default")).toBe(false);
		expect(isUsableWidgetPublicId("wgt_pub_81e53747f5f50619bc6be5c6")).toBe(true);
	});

	it("builds tryon-status upstream path with public_id query param when usable", () => {
		expect(
			buildTryonStatusUpstreamPath("pred_123", "wgt_pub_81e53747f5f50619bc6be5c6"),
		).toBe("tryon-status/pred_123?public_id=wgt_pub_81e53747f5f50619bc6be5c6");
		expect(buildTryonStatusUpstreamPath("pred_123", "")).toBe("tryon-status/pred_123");
		expect(buildTryonStatusUpstreamPath("pred_123", "wgt_pub_default")).toBe("tryon-status/pred_123");
	});
});
