import { describe, expect, it } from "vitest";
import {
	DEFAULT_RECOVERY_TEMPLATE_NAME,
	buildRecoveryTemplateComponents,
	extractProductUrlSuffix,
	normalizeTemplateStatus,
	sendMetaRecoveryTemplate,
} from "./meta-whatsapp-recovery.js";

describe("meta-whatsapp-recovery (Nuvemshop)", () => {
	it("extracts product URL suffix and builds components with optional coupon", () => {
		expect(
			extractProductUrlSuffix("https://loja.nuvemshop.com.br/produtos/vestido-linho?utm=1", "vestido-linho"),
		).toBe("produtos/vestido-linho?utm=1");

		const components = buildRecoveryTemplateComponents({
			productTitle: "Vestido Linho",
			recommendedSize: "P",
			couponCode: "VOLTE15",
			productUrl: "https://loja.nuvemshop.com.br/produtos/vestido-linho",
		});
		expect(components).toHaveLength(2);
		expect(components[0].parameters[2].text).toContain("VOLTE15");
		expect(components[1].parameters[0].text).toBe("produtos/vestido-linho");
	});

	it("normalizes template status", () => {
		expect(normalizeTemplateStatus("approved")).toBe("APPROVED");
		expect(normalizeTemplateStatus(null)).toBe("NOT_CREATED");
	});

	it("dispatches template via Meta Graph API and returns wamid", async () => {
		const res = await sendMetaRecoveryTemplate({
			phoneNumberId: "12345",
			accessToken: "token",
			toE164: "+5511988887777",
			fetchImpl: async () =>
				new Response(JSON.stringify({ messages: [{ id: "wamid.nuvem.test.1" }] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		});
		expect(res.ok).toBe(true);
		expect(res.wamid).toBe("wamid.nuvem.test.1");
		expect(DEFAULT_RECOVERY_TEMPLATE_NAME).toBe("omafit_tryon_recovery_v1");
	});
});

import {
	ALLOWED_WINDOW_MINUTES,
	normalizeAbandonmentWindowMinutes,
	toLegacyAbandonmentWindowHours,
} from "./reengagement-utils.js";

describe("abandonment_window_minutes (Nuvemshop)", () => {
	it("accepts 5..1440 minutes and falls back to legacy hours * 60", () => {
		expect(ALLOWED_WINDOW_MINUTES).toEqual([5, 15, 30, 60, 120, 360, 1440]);
		expect(normalizeAbandonmentWindowMinutes(5, 1)).toBe(5);
		expect(normalizeAbandonmentWindowMinutes(30, null)).toBe(30);
		expect(normalizeAbandonmentWindowMinutes(null, 1)).toBe(60);
		expect(normalizeAbandonmentWindowMinutes(null, 24)).toBe(1440);
		expect(normalizeAbandonmentWindowMinutes(null, 72)).toBe(1440);
		expect(toLegacyAbandonmentWindowHours(5)).toBe(1);
		expect(toLegacyAbandonmentWindowHours(1440)).toBe(24);
	});
});

import { DEFAULT_REENGAGEMENT_SETTINGS } from "./reengagement-utils.js";

describe("optional capture toggles defaults (Nuvemshop)", () => {
	it("defaults captureEmailEnabled and captureWhatsappEnabled to true", () => {
		expect(DEFAULT_REENGAGEMENT_SETTINGS.captureEmailEnabled).toBe(true);
		expect(DEFAULT_REENGAGEMENT_SETTINGS.captureWhatsappEnabled).toBe(true);
	});
});
