import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptPiiNode } from "./reengagement-crypto.js";
import { handleEmailCapture, resetEmailCaptureRateLimits } from "./widget-email-capture.js";

const SESSION = "7c056e57-01ad-4977-a76f-6927d5ab16ea";
const PUBLIC_ID = "wgt_pub_81e53747f5f50619bc6be5c6";

function payload(extra = {}) {
	return {
		shop_domain: "nuvemshop/6994912",
		public_id: PUBLIC_ID,
		email: "cliente@example.com",
		product_handle: "camiseta",
		product_title: "Camiseta",
		consent: true,
		company: "",
		tryon_session_id: SESSION,
		...extra,
	};
}

function deps(overrides = {}) {
	const saved = [];
	const pushes = [];
	const base = {
		saved,
		pushes,
		async findWidgetKey() {
			return { public_id: PUBLIC_ID, shop_domain: "arrascaneta.lojavirtualnuvem.com.br", domain: "nuvemshop/6994912", is_active: true };
		},
		async resolveShopForPublicId(row) {
			return row.domain;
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
		async findTryonSessionById(id) {
			if (id !== SESSION) return null;
			return { id: SESSION, public_id: PUBLIC_ID, created_at: new Date().toISOString() };
		},
		async findTryonSessionByPrediction(predictionId) {
			if (predictionId !== "pred-1") return null;
			return { id: SESSION, public_id: PUBLIC_ID, created_at: new Date().toISOString() };
		},
		async findLeadBySession(sessionId) {
			return saved.find((lead) => lead.tryon_session_id === sessionId) || null;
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
	vi.stubEnv("OMAFIT_PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
});

describe("widget email capture", () => {
	it("stores a valid lead for a recent try-on session of the same store", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.saved).toHaveLength(1);
		expect(d.saved[0].shop_domain).toBe("nuvemshop/6994912");
		expect(d.saved[0].tryon_session_id).toBe(SESSION);
		expect(d.saved[0].klaviyo_status).toBe("stored");
	});

	it("accepts the prediction id when the widget only knows that id", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ tryon_session_id: "", prediction_id: "pred-1" }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.saved[0].tryon_session_id).toBe(SESSION);
	});

	it("rejects a request without a try-on session", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ tryon_session_id: "" }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(403);
		expect(result.body.error).toBe("session_required");
		expect(d.saved).toHaveLength(0);
	});

	it("rejects a session from another store", async () => {
		const d = deps({
			async findTryonSessionById() {
				return { id: SESSION, public_id: "wgt_pub_otherstore", created_at: new Date().toISOString() };
			},
		});
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(403);
		expect(d.saved).toHaveLength(0);
	});

	it("rejects a session older than 24 hours", async () => {
		const d = deps({
			async findTryonSessionById() {
				return { id: SESSION, public_id: PUBLIC_ID, created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() };
			},
		});
		const result = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(403);
		expect(result.body.error).toBe("session_expired");
		expect(d.saved).toHaveLength(0);
	});

	it("rejects a second email for the same try-on session", async () => {
		const d = deps();
		const first = await handleEmailCapture(payload(), { ip: "1.1.1.1", deps: d });
		expect(first.status).toBe(200);
		const second = await handleEmailCapture(payload({ email: "outra@example.com" }), { ip: "1.1.1.1", deps: d });
		expect(second.status).toBe(409);
		expect(second.body.error).toBe("session_used");
		expect(d.saved).toHaveLength(1);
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
	});

	it("requires consent", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ consent: false }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(400);
		expect(d.saved).toHaveLength(0);
	});

	it("keeps the honeypot", async () => {
		const d = deps();
		const result = await handleEmailCapture(payload({ company: "bot" }), { ip: "1.1.1.1", deps: d });
		expect(result.status).toBe(200);
		expect(d.saved).toHaveLength(0);
	});
});
