import { describe, expect, it } from "vitest";
import {
	extractEmbeddedSignupSessionInfo,
	getWhatsappRecoveryMode,
	normalizeDeliveryStatus,
	normalizeWhatsappConnectionStatus,
} from "./whatsappEmbeddedSignup";

describe("whatsappEmbeddedSignup helpers", () => {
	it("normalizes camelCase contract payloads and enables meta mode when approved", () => {
		const status = normalizeWhatsappConnectionStatus({
			connected: true,
			missingWabaId: false,
			displayPhone: "+55 73 99999-0000",
			wabaId: "12345",
			templateStatus: "approved",
			embeddedSignupReady: true,
			metaAppId: "999",
			metaConfigId: "888",
		});
		expect(status).toEqual({
			connected: true,
			missingWabaId: false,
			displayPhone: "+55 73 99999-0000",
			wabaId: "12345",
			templateStatus: "approved",
			embeddedSignupReady: true,
			metaAppId: "999",
			metaConfigId: "888",
		});
		expect(getWhatsappRecoveryMode(status)).toBe("meta");
	});

	it("supports legacy snake_case payloads and stays in manual mode until template is approved", () => {
		const status = normalizeWhatsappConnectionStatus({
			connected: true,
			display_phone: "+55 11 98888-7777",
			waba_id: "54321",
			template_status: "PENDING",
		});
		expect(status.displayPhone).toBe("+55 11 98888-7777");
		expect(status.templateStatus).toBe("pending");
		expect(status.embeddedSignupReady).toBe(false);
		expect(getWhatsappRecoveryMode(status)).toBe("manual");
	});

	it("normalizes delivery statuses for badges", () => {
		expect(normalizeDeliveryStatus("sent")?.key).toBe("sent");
		expect(normalizeDeliveryStatus("delivered")?.key).toBe("delivered");
		expect(normalizeDeliveryStatus("read")?.key).toBe("read");
		expect(normalizeDeliveryStatus("failed")?.key).toBe("failed");
		expect(normalizeDeliveryStatus(null)).toBeNull();
	});

	it("extracts waba_id and phone_number_id only from facebook.com origins", () => {
		const ok = extractEmbeddedSignupSessionInfo(
			"https://www.facebook.com",
			JSON.stringify({
				type: "WA_EMBEDDED_SIGNUP",
				event: "FINISH",
				data: { waba_id: "w1", phone_number_id: "p2" },
			}),
		);
		expect(ok).toEqual({ waba_id: "w1", phone_number_id: "p2" });

		expect(
			extractEmbeddedSignupSessionInfo(
				"https://evil.example.com",
				JSON.stringify({
					type: "WA_EMBEDDED_SIGNUP",
					event: "FINISH",
					data: { waba_id: "w1", phone_number_id: "p2" },
				}),
			),
		).toBeNull();
	});
});
