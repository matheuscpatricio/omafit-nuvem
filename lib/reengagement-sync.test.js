import crypto from "node:crypto";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { syncAbandonedTryonsForShop, hashContactValue } from "./reengagement-sync.js";

function encryptTestPii(plain, secret) {
	const key = crypto.createHash("sha256").update(secret, "utf8").digest();
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
	const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `enc:v1:${iv.toString("base64")}:${Buffer.concat([enc, tag]).toString("base64")}`;
}

describe("syncAbandonedTryonsForShop (Nuvemshop)", () => {
	const prevUrl = process.env.SUPABASE_URL;
	const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
	const prevPii = process.env.PII_ENCRYPTION_KEY;

	beforeEach(() => {
		process.env.SUPABASE_URL = "https://example.supabase.co";
		process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
		process.env.PII_ENCRYPTION_KEY = "test-pii-secret";
	});

	afterEach(() => {
		process.env.SUPABASE_URL = prevUrl;
		process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
		process.env.PII_ENCRYPTION_KEY = prevPii;
	});

	it("materializes new abandoned try-ons with phone_masked + contact_phone_hash and backfills existing rows", async () => {
		const phone = "+5511999998888";
		const encPhone = encryptTestPii(phone, "test-pii-secret");
		const insertedBodies = [];
		const patchedBodies = [];

		const mockFetch = async (url, init = {}) => {
			const method = init.method || "GET";
			if (method === "GET" && url.includes("/rest/v1/abandoned_tryons?")) {
				return new Response(
					JSON.stringify([
						{
							id: "ab-existing-1",
							tryon_session_id: "sess-old",
							shopper_id: "shopper-old",
							contact_email_hash: "eh-old",
							contact_phone_hash: null,
							phone_masked: null,
						},
					]),
					{ status: 200 },
				);
			}
			if (method === "GET" && url.includes("/rest/v1/shopper_devices?")) {
				return new Response(JSON.stringify([]), { status: 200 });
			}
			if (method === "GET" && url.includes("/rest/v1/session_analytics?")) {
				return new Response(
					JSON.stringify([
						{
							tryon_session_id: "sess-new",
							product_id: "prod-1",
							product_name: "Camiseta Preta",
							recommended_size: "M",
							created_at: "2026-12-24T12:00:00.000Z",
						},
					]),
					{ status: 200 },
				);
			}
			if (method === "GET" && url.includes("/rest/v1/tryon_sessions?")) {
				return new Response(
					JSON.stringify([
						{
							id: "sess-new",
							shopper_id: "shopper-new",
							customer_email: null,
							product_id: "prod-1",
							created_at: "2026-12-24T12:00:00.000Z",
						},
					]),
					{ status: 200 },
				);
			}
			if (method === "GET" && url.includes("/rest/v1/shoppers?")) {
				return new Response(
					JSON.stringify([
						{
							id: "shopper-new",
							email: "ana@example.com",
							phone_e164_encrypted: encPhone,
							phone_masked: "+5511••••8888",
						},
						{
							id: "shopper-old",
							email: "joao@example.com",
							phone_e164_encrypted: encPhone,
							phone_masked: "+5511••••8888",
						},
					]),
					{ status: 200 },
				);
			}
			if (method === "PATCH" && url.includes("/rest/v1/abandoned_tryons?id=eq.ab-existing-1")) {
				patchedBodies.push(JSON.parse(init.body));
				return new Response(null, { status: 204 });
			}
			if (method === "POST" && url.includes("/rest/v1/abandoned_tryons")) {
				insertedBodies.push(JSON.parse(init.body));
				return new Response("", { status: 201 });
			}
			return new Response("[]", { status: 200 });
		};

		const res = await syncAbandonedTryonsForShop("nuvemshop:12345", {
			windowMinutes: 5,
			fetchImpl: mockFetch,
			nowMs: Date.parse("2026-12-24T12:10:00.000Z"),
		});

		expect(res).toEqual({ inserted: 1, backfilled: 1 });
		expect(patchedBodies).toHaveLength(1);
		expect(patchedBodies[0]).toEqual({
			phone_masked: "+5511••••8888",
			contact_phone_hash: hashContactValue(phone),
		});
		expect(insertedBodies).toHaveLength(1);
		expect(insertedBodies[0][0]).toMatchObject({
			shop_domain: "nuvemshop:12345",
			tryon_session_id: "sess-new",
			shopper_id: "shopper-new",
			phone_masked: "+5511••••8888",
			contact_phone_hash: hashContactValue(phone),
			email_masked: "a***a@example.com",
			status: "abandoned",
		});
	});
});
