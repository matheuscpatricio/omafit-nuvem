import { describe, expect, it } from "vitest";
import {
	filterHeatmapProducts,
	formatAnalyticsCurrency,
	formatFitLabel,
	formatPercent,
	getAnalyticsCopy,
	getHeatmapCellStyle,
	normalizePeriodDays,
} from "./AnalyticsSection";

describe("AnalyticsSection helpers", () => {
	it("normalizes period days to 7, 30, or 90", () => {
		expect(normalizePeriodDays("7")).toBe("7");
		expect(normalizePeriodDays(30)).toBe("30");
		expect(normalizePeriodDays("90")).toBe("90");
		expect(normalizePeriodDays("365")).toBe("30");
	});

	it("maps heatmap cell intensity cleanly across color tiers", () => {
		expect(getHeatmapCellStyle(0, 10).backgroundColor).toBe("#F6F6F7");
		expect(getHeatmapCellStyle(1, 10).backgroundColor).toBe("#EEF2FF");
		expect(getHeatmapCellStyle(4, 10).backgroundColor).toBe("#C7D2FE");
		expect(getHeatmapCellStyle(6, 10)).toMatchObject({ backgroundColor: "#818CF8", color: "#FFFFFF" });
		expect(getHeatmapCellStyle(10, 10)).toMatchObject({ backgroundColor: "#4338CA", color: "#FFFFFF" });
	});

	it("filters heatmap products by search query and Top 15 vs All", () => {
		const products = Array.from({ length: 20 }, (_, i) => ({
			productId: `p_${i + 1}`,
			productTitle: i === 17 ? "Vestido Linho Bege" : `Calça Alfaiataria ${i + 1}`,
			productHandle: i === 17 ? "vestido-linho-bege" : `calca-${i + 1}`,
		}));
		expect(filterHeatmapProducts(products, "", "top15")).toHaveLength(15);
		expect(filterHeatmapProducts(products, "", "all")).toHaveLength(20);
		expect(filterHeatmapProducts(products, "linho", "top15")).toHaveLength(1);
	});

	it("formats fit labels and percentages in pt-BR, en, and es", () => {
		expect(formatFitLabel("tight", 0, getAnalyticsCopy("pt-BR"))).toBe("Justo");
		expect(formatFitLabel("regular", 1, getAnalyticsCopy("en"))).toBe("Regular");
		expect(formatFitLabel("loose", 2, getAnalyticsCopy("es"))).toBe("Holgado");
		expect(formatPercent(18.74, 1)).toBe("18.7");
		expect(formatAnalyticsCurrency(990, "BRL", "pt-BR")).toContain("990");
	});
});
