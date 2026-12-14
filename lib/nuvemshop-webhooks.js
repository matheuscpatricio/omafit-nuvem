import { createHmac, timingSafeEqual } from "crypto";

function safeEqualHex(expected, received) {
	const left = Buffer.from(String(expected || "").trim().toLowerCase());
	const right = Buffer.from(String(received || "").trim().toLowerCase());
	if (!left.length || left.length !== right.length) return false;
	return timingSafeEqual(left, right);
}

export function verifyNuvemshopWebhookSignature(rawBody, signature, secret) {
	const normalizedSecret = String(secret || "");
	const normalizedSignature = String(signature || "").trim();
	if (!normalizedSecret || !normalizedSignature || rawBody == null) return false;
	const digest = createHmac("sha256", normalizedSecret).update(rawBody).digest("hex");
	return safeEqualHex(digest, normalizedSignature);
}

export function verifyNuvemshopWebhookSignatureWithSecrets(rawBody, signature, secrets) {
	const uniqueSecrets = Array.from(
		new Set(
			(Array.isArray(secrets) ? secrets : [secrets])
				.map((value) => String(value || "").trim())
				.filter(Boolean),
		),
	);
	return uniqueSecrets.some((secret) =>
		verifyNuvemshopWebhookSignature(rawBody, signature, secret),
	);
}

function presentKeys(payload) {
	return Object.keys(payload || {}).filter((key) => {
		const value = payload[key];
		return value !== undefined && value !== null && value !== "";
	});
}

/**
 * Webhooks obrigatorios de privacidade nao trazem o campo `event`.
 * Os demais webhooks da API sempre trazem.
 */
export function classifyNuvemshopCompliance(payload) {
	const body = payload && typeof payload === "object" ? payload : {};
	const event = String(body.event || "").trim().toLowerCase();
	if (event === "store/redact" || (event.includes("store") && event.includes("redact"))) {
		return "store_redact";
	}
	if (
		event === "customers/redact" ||
		event === "customer/redact" ||
		(event.includes("customer") && event.includes("redact"))
	) {
		return "customer_redact";
	}
	if (event.includes("data_request")) return "customer_data_request";
	if (event) return null;
	if (body.data_request) return "customer_data_request";
	if (body.customer || body.orders_to_redact) return "customer_redact";
	const keys = presentKeys(body);
	if (keys.length === 1 && keys[0] === "store_id") return "store_redact";
	return null;
}
