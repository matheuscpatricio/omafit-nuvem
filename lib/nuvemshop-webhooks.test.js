import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
	classifyNuvemshopCompliance,
	verifyNuvemshopWebhookSignature,
} from "./nuvemshop-webhooks.js";

const SECRET = "app-secret";

function sign(body) {
	return createHmac("sha256", SECRET).update(body).digest("hex");
}

describe("verifyNuvemshopWebhookSignature", () => {
	it("confere o corpo cru e rejeita assinatura ausente ou trocada", () => {
		const body = Buffer.from('{"store_id":123}');
		expect(verifyNuvemshopWebhookSignature(body, sign(body), SECRET)).toBe(true);
		expect(verifyNuvemshopWebhookSignature(body, sign(Buffer.from("outro")), SECRET)).toBe(false);
		expect(verifyNuvemshopWebhookSignature(body, "", SECRET)).toBe(false);
		expect(verifyNuvemshopWebhookSignature(body, sign(body), "")).toBe(false);
	});
});

describe("classifyNuvemshopCompliance", () => {
	it("reconhece os tres webhooks obrigatorios sem campo event", () => {
		expect(classifyNuvemshopCompliance({ store_id: 123 })).toBe("store_redact");
		expect(
			classifyNuvemshopCompliance({
				store_id: 123,
				customer: { id: 1, email: "a@b.co" },
				orders_to_redact: [10],
			}),
		).toBe("customer_redact");
		expect(
			classifyNuvemshopCompliance({
				store_id: 123,
				customer: { id: 1 },
				orders_requested: [10],
				data_request: { id: 456 },
			}),
		).toBe("customer_data_request");
	});

	it("nao trata webhook operacional como pedido de exclusao", () => {
		expect(classifyNuvemshopCompliance({ store_id: 123, event: "order/paid", id: 9 })).toBe(null);
		expect(classifyNuvemshopCompliance({ store_id: 123, event: "app/uninstalled", id: 1 })).toBe(
			null,
		);
	});

	it("aceita o nome do evento quando a plataforma o envia", () => {
		expect(classifyNuvemshopCompliance({ store_id: 123, event: "store/redact" })).toBe(
			"store_redact",
		);
		expect(classifyNuvemshopCompliance({ store_id: 123, event: "customers/redact" })).toBe(
			"customer_redact",
		);
	});
});
