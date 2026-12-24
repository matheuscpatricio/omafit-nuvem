import { describe, expect, it, vi } from "vitest";
import {
	buildAnalyticsSummary,
	enrichSessionsWithNuvemshopProducts,
	loadNuvemshopOrdersByProduct,
	sortSizes,
} from "./analytics-summary.js";

describe("analytics-summary", () => {
	it("orders letter and numeric sizes canonically", () => {
		expect(sortSizes(["XG", "P", "PP", "G", "M", "GG"])).toEqual(["PP", "P", "M", "G", "GG", "XG"]);
		expect(sortSizes(["44", "36", "34", "40", "38"])).toEqual(["34", "36", "38", "40", "44"]);
		expect(sortSizes(["40", "M", "36", "P"])).toEqual(["P", "M", "36", "40"]);
	});

	it("builds unified 4-block product analytics summary", () => {
		const summary = buildAnalyticsSummary({
			sessions: [
				{
					product_id: "501",
					product_title: "Vestido Midi Linho",
					product_handle: "vestido-midi-linho",
					product_image_url: "https://cdn.example.com/501.jpg",
					gender: "female",
					height: 166,
					weight: 61,
					recommended_size: "M",
					fit_preference_index: 1,
				},
				{
					product_id: "501",
					gender: "female",
					height: 160,
					weight: 54,
					recommended_size: "P",
					fit_preference_index: 0,
				},
				{
					product_id: "501",
					gender: "female",
					height: 168,
					weight: 63,
					recommended_size: "M",
					fit_preference_index: 1,
				},
			],
			orderMetrics: {
				ordersBefore: 50,
				ordersAfter: 80,
				omafitOrdersAfter: 1,
				omafitRevenueAfter: 299.9,
				returnsBefore: 5,
				returnsAfter: 4,
			},
			ordersByProduct: { "501": 1 },
			periodDays: 30,
			currency: "BRL",
		});

		expect(summary.periodDays).toBe(30);
		expect(summary.kpis.totalSessions).toBe(3);
		expect(summary.kpis.recommendationRatePercent).toBe(100);
		expect(summary.kpis.omafitOrders).toBe(1);
		expect(summary.kpis.omafitConversionPercent).toBe(33.3);
		expect(summary.kpis.returnsRatePercent).toBe(5);
		expect(summary.kpis.returnsDeltaPercent).toBe(-5);

		expect(summary.productHeatmap.sizes).toEqual(["P", "M"]);
		expect(summary.productHeatmap.maxCount).toBe(2);
		expect(summary.productHeatmap.products[0]).toMatchObject({
			productId: "501",
			productTitle: "Vestido Midi Linho",
			productHandle: "vestido-midi-linho",
			productImageUrl: "https://cdn.example.com/501.jpg",
			topSize: "M",
		});
		expect(summary.productHeatmap.products[0].cells.M).toEqual({ count: 2, percent: 66.7 });
		expect(summary.topProducts[0]).toMatchObject({
			productId: "501",
			preferredFit: "regular",
			orders: 1,
			conversionPercent: 33.3,
		});
		expect(summary.audienceProfile.byGender.female.count).toBe(3);
	});

	it("enriches missing product title, handle, and image from Nuvemshop API", async () => {
		const nuvemshopApi = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				id: 999,
				name: { pt: "Jaqueta Jeans" },
				handle: { pt: "jaqueta-jeans" },
				images: [{ src: "https://cdn.nuvemshop.com/999.jpg" }],
			}),
		});

		const enriched = await enrichSessionsWithNuvemshopProducts(
			[{ product_id: "999", recommended_size: "G" }],
			{ session: { accessToken: "tok", store: { language: "pt" } }, nuvemshopApi },
		);

		expect(enriched[0]).toMatchObject({
			product_title: "Jaqueta Jeans",
			product_handle: "jaqueta-jeans",
			product_image_url: "https://cdn.nuvemshop.com/999.jpg",
		});
	});

	it("counts per-product attributed orders from Nuvemshop order items", async () => {
		const nuvemshopApi = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				id: 777,
				products: [{ product_id: 501 }, { product_id: 501 }, { product_id: 502 }],
			}),
		});

		const counts = await loadNuvemshopOrdersByProduct(["777"], {
			session: { accessToken: "tok" },
			nuvemshopApi,
		});
		expect(counts).toEqual({ "501": 1, "502": 1 });
	});
});
