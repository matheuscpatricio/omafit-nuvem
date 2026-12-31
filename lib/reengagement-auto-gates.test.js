import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	saveReengagementSettings,
	runAutoWhatsappReengagement,
	parseAutoAllowlist,
	isPhoneAllowedByAutoAllowlist,
} from "./reengagement.js";

const TEST_PII_KEY = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://mock.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY.toString("base64");

function encryptPii(plaintext) {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", TEST_PII_KEY, iv);
	const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `enc:v1:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}

function jsonResp(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function createMockEnv({
	settingsRows = [],
	abandonedRows = [],
	shopper = null,
	consents = [],
	unsubscribes = [],
	profiles = [],
	priorSends = [],
	claimConflict = false,
	metaOk = true,
} = {}) {
	const calls = { meta: [], claims: [], patches: [], settingsUpserts: [] };

	const fetchImpl = async (urlStr, opts = {}) => {
		const url = String(urlStr);
		const method = String(opts.method || "GET").toUpperCase();
		const body = opts.body ? JSON.parse(opts.body) : null;

		if (url.includes("graph.facebook.com")) {
			calls.meta.push({ url, method, body });
			if (!metaOk) return jsonResp({ error: { message: "Meta error", code: 131030 } }, 400);
			return jsonResp({ messages: [{ id: "wamid.nuvem.123" }] }, 200);
		}
		if (url.includes("/rest/v1/reengagement_settings")) {
			if (method === "POST") {
				calls.settingsUpserts.push({ url, body });
				return jsonResp([body], 201);
			}
			return jsonResp(settingsRows, 200);
		}
		if (url.includes("/rest/v1/shop_whatsapp_connections")) {
			return jsonResp([
				{
					id: "conn-nuv-1",
					store_platform: "nuvemshop",
					store_key: "nuvemshop/6994912",
					phone_number_id: "1279287221928200",
					waba_id: "waba-nuv-1",
					display_phone: "+1 555-188-1298",
					access_token: encryptPii("meta-nuvem-token"),
					connected_at: "2026-12-24T20:00:00Z",
				},
			]);
		}
		if (url.includes("/rest/v1/whatsapp_templates")) {
			return jsonResp([
				{
					name: "omafit_tryon_recovery_v1",
					language: "pt_BR",
					status: "APPROVED",
					synced_at: "2026-12-28T04:00:00Z",
				},
			]);
		}
		if (url.includes("/rest/v1/abandoned_tryons")) return jsonResp(abandonedRows);
		if (url.includes("/rest/v1/shoppers")) return jsonResp(shopper ? [shopper] : []);
		if (url.includes("/rest/v1/shopper_consents")) return jsonResp(consents);
		if (url.includes("/rest/v1/reengagement_unsubscribes")) return jsonResp(unsubscribes);
		if (url.includes("/rest/v1/shopper_shop_profiles")) return jsonResp(profiles);
		if (url.includes("/rest/v1/reengagement_sends")) {
			if (method === "GET") return jsonResp(priorSends);
			if (method === "POST") {
				calls.claims.push(body);
				if (claimConflict) {
					return jsonResp({ code: "23505", message: "duplicate key value" }, 409);
				}
				return jsonResp([{ ...body, id: "claim-nuv-1" }], 201);
			}
			if (method === "PATCH") {
				calls.patches.push({ url, body });
				return jsonResp([{ id: "claim-nuv-1", ...body }], 200);
			}
		}
		return jsonResp([], 200);
	};

	return { fetchImpl, calls };
}

const BASE_ABANDONED = {
	id: "ab-nuv-1",
	shop_domain: "nuvemshop/6994912",
	shopper_id: "shopper-nuv-1",
	status: "abandoned",
	phone_masked: "+55 ** ****-1471",
	contact_phone_hash: "hash-phone-nuv-1",
	product_title: "Camiseta Linho",
	product_handle: "camiseta-linho",
	product_url: "https://loja.nuvemshop.com/produtos/camiseta-linho",
	recommended_size: "G",
	tryon_at: "2026-12-30T10:00:00Z",
};

const BASE_SHOPPER = {
	id: "shopper-nuv-1",
	email: "cliente@example.com",
	phone_e164_encrypted: encryptPii("+5571999991471"),
	phone_masked: "+55 ** ****-1471",
};

const GRANTED_CONSENT = [
	{
		shopper_id: "shopper-nuv-1",
		scope: "merchant_reengagement_whatsapp",
		status: "granted",
		shop_domain: "nuvemshop/6994912",
		created_at: "2026-12-24T21:12:44Z",
	},
];

describe("Nuvemshop reengagement settings save & auto-dispatch safety gates", () => {
	it("saveReengagementSettings sets enabled=true when whatsappAutoEnabled=true is saved without explicit enabled", async () => {
		const { fetchImpl, calls } = createMockEnv();
		const res = await saveReengagementSettings(
			"nuvemshop/6994912",
			{ whatsappAutoEnabled: true, abandonmentWindowMinutes: 30 },
			{ fetchImpl },
		);
		expect(res.ok).toBe(true);
		expect(calls.settingsUpserts).toHaveLength(1);
		expect(calls.settingsUpserts[0].url).toContain("on_conflict=shop_domain");
		expect(calls.settingsUpserts[0].body.enabled).toBe(true);
		expect(calls.settingsUpserts[0].body.whatsapp_auto_enabled).toBe(true);
		expect(calls.settingsUpserts[0].body.abandonment_window_minutes).toBe(30);
	});

	it("requires BOTH enabled=true AND whatsapp_auto_enabled=true", async () => {
		for (const row of [
			{ shop_domain: "nuvemshop/6994912", enabled: false, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: false, abandonment_window_minutes: 60 },
		]) {
			const { fetchImpl, calls } = createMockEnv({
				settingsRows: [row],
				abandonedRows: [BASE_ABANDONED],
				shopper: BASE_SHOPPER,
				consents: GRANTED_CONSENT,
			});
			const res = await runAutoWhatsappReengagement({
				storeKey: "nuvemshop/6994912",
				skipSync: true,
				fetchImpl,
			});
			expect(res.ok).toBe(true);
			expect(res.shopsChecked).toBe(0);
			expect(res.sent).toBe(0);
			expect(calls.meta).toHaveLength(0);
		}
	});

	it("skips revoked consent and shopper_shop_profiles WhatsApp opt-out", async () => {
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const { fetchImpl, calls } = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			profiles: [{ id: "p-1", marketing_whatsapp_revoked_at: "2026-12-29T10:00:00Z", consent_revoked_at: null }],
		});
		const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
		expect(res.sent).toBe(0);
		expect(res.skipped).toBe(1);
		expect(calls.meta).toHaveLength(0);
	});

	it("skips when prior manual send exists for abandoned_tryon_id", async () => {
		const { fetchImpl, calls } = createMockEnv({
			settingsRows: [
				{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
			],
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			priorSends: [{ id: "s-1", abandoned_tryon_id: "ab-nuv-1", channel: "whatsapp", mode: "manual", status: "sent", sent_at: "2026-12-28T10:00:00Z" }],
		});
		const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
		expect(res.sent).toBe(0);
		expect(res.skipped).toBe(1);
		expect(calls.claims).toHaveLength(0);
		expect(calls.meta).toHaveLength(0);
	});

	it("claims atomically with pending status and skips on 409/23505 conflict without calling Meta", async () => {
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const conflict = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			claimConflict: true,
		});
		const conflictRes = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl: conflict.fetchImpl });
		expect(conflictRes.sent).toBe(0);
		expect(conflictRes.skipped).toBe(1);
		expect(conflict.calls.claims).toHaveLength(1);
		expect(conflict.calls.claims[0].status).toBe("pending");
		expect(conflict.calls.meta).toHaveLength(0);

		const happy = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const happyRes = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl: happy.fetchImpl });
		expect(happyRes.sent).toBe(1);
		expect(happy.calls.claims[0].status).toBe("pending");
		expect(happy.calls.meta).toHaveLength(1);
		expect(happy.calls.patches[0].body.status).toBe("sent");
		expect(happy.calls.patches[0].body.provider_message_id).toBe("wamid.nuvem.123");
	});

	it("enforces OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST and supports dryRun", async () => {
		expect(isPhoneAllowedByAutoAllowlist("+5571999991471", parseAutoAllowlist("+5571999991471"))).toBe(true);
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const blocked = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const blockedRes = await runAutoWhatsappReengagement({
			skipSync: true,
			allowlist: "+5511999990000",
			fetchImpl: blocked.fetchImpl,
		});
		expect(blockedRes.sent).toBe(0);
		expect(blockedRes.skipped).toBe(1);
		expect(blocked.calls.meta).toHaveLength(0);

		const dry = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const dryRes = await runAutoWhatsappReengagement({
			skipSync: true,
			dryRun: true,
			allowlist: "+5571999991471",
			fetchImpl: dry.fetchImpl,
		});
		expect(dryRes.ok).toBe(true);
		expect(dryRes.dryRun).toBe(true);
		expect(dryRes.sent).toBe(0);
		expect(dryRes.wouldSend).toBe(1);
		expect(dryRes.candidates).toHaveLength(1);
		expect(dryRes.candidates[0].abandonedTryonId).toBe("ab-nuv-1");
		expect(dry.calls.claims).toHaveLength(0);
		expect(dry.calls.meta).toHaveLength(0);
	});
});
