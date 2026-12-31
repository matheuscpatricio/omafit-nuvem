
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptPiiNode } from "./reengagement-crypto.js";
import {
	emailCaptureCanonical,
	handleEmailCapture,
	resetEmailCaptureRateLimits,
} from "./widget-email-capture.js";

const secret = "test-widget-secret";

function sign(payload) {
	const canonical = emailCaptureCanonical({
		shopDomain: payload.shop_domain,
		publicId: payload.public_id,
		timestamp: payload.timestamp,
		email: payload.email,
		productHandle: payload.product_handle,
	});
	return createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
}

function payload(extra = {}) {
	const body = {
		shop_domain: "nuvemshop/6994912",
		public_id: "wgt_pub_81e53747f5f50619bc6be5c6",
		timestamp: Math.floor(Date.now() / 1000),
		email: "cliente@example.com",
		product_handle: "camiseta",
		product_title: "Camiseta",
		consent: true,
		company: "",
		...extra,
	};
	body.signature = extra.signature ?? sign(body);
	return body;
}

function deps(overrides = {}) {
	const saved = [];
	const pushes = [];
	const base = {
		saved,
		pushes,
		async findWidgetKey() {
			return { public_id: "wgt_pub_81e53747f5f50619bc6be5c6", shop_domain: "nuvemshop/6994912", is_active: true };
		},
		async resolveShopForPublicId(row) {
			return row.shop_domain;
		},
		async isCaptureEnabled() {
			return true;
		},
		async getConnection() {
			return null;
		},
		async countRecentLeads() {
			return 0;
		},
		async findLead() {
			return null;
		},
		async saveLead(lead) {
			saved.push(lead);
		},
		async pushEmail(args) {
			pushes.push(args);
			return { ok: true };
		},
	};
	return { ...base, ...overrides, saved, pushes };
}

beforeEach(() => {
	resetEmailCaptureRateLimits();
	vi.stubEnv("WIDGET_CATALOG_HMAC_SECRET", secret);
	vi.stubEnv("OMAFIT_PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
});

describe("widget email capture", () => {
	it("stores a valid signed lead without Klaviyo when the store is not connected", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(result.body.ok).toBe(true);
		expect(d.saved).toHaveLength(1);
		expect(d.saved[0].shop_domain).toBe("nuvemshop/6994912");
		expect(d.saved[0].email).toBe("cliente@example.com");
		expect(d.saved[0].klaviyo_status).toBe("stored");
		expect(d.pushes).toHaveLength(0);
	});

	it("rejects a bad signature", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ signature: "00" }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(401);
		expect(d.saved).toHaveLength(0);
	});

	it("rejects when the capture toggle is off", async () => {
		const d = deps({ async isCaptureEnabled() { return false; } });
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(403);
		expect(result.body.error).toBe("not_enabled");
		expect(d.saved).toHaveLength(0);
	});

	it("pushes to Klaviyo when the store has an enabled encrypted connection", async () => {
		const encrypted = encryptPiiNode("pk_live_secret_key");
		expect(String(encrypted).startsWith("enc:v1:")).toBe(true);
		const d = deps({
			async getConnection() {
				return { enabled: true, private_api_key: encrypted, list_id: "AbC123" };
			},
		});
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.pushes).toHaveLength(1);
		expect(d.pushes[0].apiKey).toBe("pk_live_secret_key");
		expect(d.saved[0].klaviyo_status).toBe("synced");
		expect(JSON.stringify(result.body)).not.toContain("pk_live_secret_key");
	});

	it("does not push when the Klaviyo connection is disabled", async () => {
		const encrypted = encryptPiiNode("pk_live_secret_key");
		const d = deps({
			async getConnection() {
				return { enabled: false, private_api_key: encrypted, list_id: "" };
			},
		});
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.pushes).toHaveLength(0);
		expect(d.saved[0].klaviyo_status).toBe("stored");
	});

	it("keeps the lead when Klaviyo fails", async () => {
		const encrypted = encryptPiiNode("pk_live_secret_key");
		const d = deps({
			async getConnection() {
				return { enabled: true, private_api_key: encrypted, list_id: "" };
			},
			async pushEmail() {
				return { ok: false, error: "klaviyo_rejected" };
			},
		});
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.saved).toHaveLength(1);
		expect(d.saved[0].klaviyo_status).toBe("error");
		expect(d.saved[0].klaviyo_error).toBe("klaviyo_rejected");
	});

	it("requires consent", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ consent: false }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(400);
		expect(d.saved).toHaveLength(0);
	});
});
