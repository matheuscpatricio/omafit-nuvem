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
