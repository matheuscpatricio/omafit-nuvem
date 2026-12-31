import crypto from "node:crypto";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
	syncAbandonedTryonsForShop,
	hashContactValue,
	decryptPiiNode,
} from "./reengagement-sync.js";

const TEST_PII_KEY_B64 = crypto.randomBytes(32).toString("base64");
const OTHER_PII_KEY_B64 = crypto.randomBytes(32).toString("base64");

function encryptTestPii(plain, keyB64) {
	const key = Buffer.from(keyB64, "base64");
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
	const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `enc:v1:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}

describe("decryptPiiNode in reengagement-sync", () => {
	const prevPii = process.env.OMAFIT_PII_ENCRYPTION_KEY;

	beforeEach(() => {
		process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY_B64;
	});

	afterEach(() => {
		if (prevPii === undefined) delete process.env.OMAFIT_PII_ENCRYPTION_KEY;
		else process.env.OMAFIT_PII_ENCRYPTION_KEY = prevPii;
	});

	it("decrypts 3-part enc:v1 ciphertext matching Supabase pii-crypto format", () => {
		const phone = "+5511999998888";
		const enc = encryptTestPii(phone, TEST_PII_KEY_B64);
		expect(enc.split(":")).toHaveLength(3);
		expect(decryptPiiNode(enc)).toBe(phone);
	});

	it("returns empty string when encrypted with a different key or when key is missing", () => {
		const enc = encryptTestPii("+5511999998888", OTHER_PII_KEY_B64);
		expect(decryptPiiNode(enc)).toBe("");

		delete process.env.OMAFIT_PII_ENCRYPTION_KEY;
		const encCurrent = encryptTestPii("+5511999998888", TEST_PII_KEY_B64);
		expect(decryptPiiNode(encCurrent)).toBe("");
	});

	it("passes through unencrypted legacy values and rejects malformed ciphertext", () => {
		expect(decryptPiiNode("+5511999998888")).toBe("+5511999998888");
		expect(decryptPiiNode("")).toBe("");
		expect(decryptPiiNode("enc:v1:part2:part3")).toBe("");
	});
});

describe("syncAbandonedTryonsForShop (Nuvemshop)", () => {
	const prevUrl = process.env.SUPABASE_URL;
	const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
	const prevPii = process.env.OMAFIT_PII_ENCRYPTION_KEY;

	beforeEach(() => {
		process.env.SUPABASE_URL = "https://example.supabase.co";
		process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
		process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY_B64;
	});

	afterEach(() => {
		if (prevUrl === undefined) delete process.env.SUPABASE_URL;
		else process.env.SUPABASE_URL = prevUrl;
		if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
		else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
		if (prevPii === undefined) delete process.env.OMAFIT_PII_ENCRYPTION_KEY;
		else process.env.OMAFIT_PII_ENCRYPTION_KEY = prevPii;
	});

	it("materializes new abandoned try-ons with phone_masked + contact_phone_hash and backfills existing rows", async () => {
		const phone = "+5511999998888";
		const encPhone = encryptTestPii(phone, TEST_PII_KEY_B64);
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

describe("syncAbandonedTryonsForShop with undecryptable phones", () => {
	const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "OMAFIT_PII_ENCRYPTION_KEY"];
	const previous = {};

	beforeEach(() => {
		for (const k of keys) previous[k] = process.env[k];
		process.env.SUPABASE_URL = "https://example.supabase.co";
		process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
		process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY_B64;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of keys) {
			if (previous[k] === undefined) delete process.env[k];
			else process.env[k] = previous[k];
		}
	});

	it.each(["sessions", "devices", "backfill"])(
		"keeps 1 bad row with its email and an empty phone while processing 2 good rows (%s)",
		async (source) => {
			const phones = {
				"shopper-good-1": "+5511999990001",
				"shopper-bad": "+5511999990002",
				"shopper-good-2": "+5511999990003",
			};
			const ids = Object.keys(phones);
			const badCipher = encryptTestPii(phones["shopper-bad"], OTHER_PII_KEY_B64);
			const shoppers = ids.map((id, i) => ({
				id,
				email: "person" + i + "@example.com",
				phone_e164_encrypted:
					id === "shopper-bad" ? badCipher : encryptTestPii(phones[id], TEST_PII_KEY_B64),
				phone_masked: "+5511••••0000",
			}));
			const inserted = [];
			const patched = [];
			const patchedBodies = [];
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			const json = (data) => new Response(JSON.stringify(data), { status: 200 });

			const mockFetch = async (url, init = {}) => {
				const method = init.method || "GET";
				if (method === "GET" && url.includes("/rest/v1/abandoned_tryons?")) {
					return json(
						source === "backfill"
							? ids.map((id) => ({
									id: "ab-" + id,
									tryon_session_id: null,
									shopper_id: id,
									contact_phone_hash: null,
									phone_masked: null,
								}))
							: [],
					);
				}
				if (method === "GET" && url.includes("/rest/v1/shopper_devices?")) {
					return json(
						source === "backfill"
							? []
							: ids.map((id) => ({ shopper_id: id, linked_at: "2026-12-24T12:00:00.000Z" })),
					);
				}
				if (method === "GET" && url.includes("/rest/v1/session_analytics?")) {
					return json(
						source === "sessions"
							? ids.map((id) => ({
									tryon_session_id: "sess-" + id,
									product_id: "prod-1",
									product_name: "Camiseta",
									created_at: "2026-12-24T12:00:00.000Z",
								}))
							: [],
					);
				}
				if (method === "GET" && url.includes("/rest/v1/tryon_sessions?")) {
					return json(
						ids.map((id) => ({
							id: "sess-" + id,
							shopper_id: id,
							customer_email: null,
							product_id: "prod-1",
							created_at: "2026-12-24T12:00:00.000Z",
						})),
					);
				}
				if (method === "GET" && url.includes("/rest/v1/shoppers?")) return json(shoppers);
				if (method === "PATCH" && url.includes("/rest/v1/abandoned_tryons?")) {
					patched.push(decodeURIComponent(url.split("id=eq.")[1]));
					patchedBodies.push(JSON.parse(String(init.body)));
					return new Response(null, { status: 204 });
				}
				if (method === "POST" && url.includes("/rest/v1/abandoned_tryons")) {
					inserted.push(...JSON.parse(String(init.body)));
					return new Response("", { status: 201 });
				}
				return json([]);
			};

			const res = await syncAbandonedTryonsForShop("nuvemshop:12345", {
				windowMinutes: 5,
				fetchImpl: mockFetch,
				nowMs: Date.parse("2026-12-24T12:10:00.000Z"),
			});

			if (source === "backfill") {
				// Backfill only fills phone fields, so the bad phone is left untouched.
				expect(res).toEqual({ inserted: 0, backfilled: 2 });
				expect(patched).toEqual(["ab-shopper-good-1", "ab-shopper-good-2"]);
			} else {
				expect(res).toEqual({ inserted: 3, backfilled: 0 });
				expect(
					inserted.map((r) => [
						r.shopper_id,
						r.contact_email_hash,
						r.email_masked,
						r.contact_phone_hash,
						r.phone_masked,
					]),
				).toEqual([
					[
						"shopper-good-1",
						hashContactValue("person0@example.com"),
						"p***0@example.com",
						hashContactValue(phones["shopper-good-1"]),
						"+5511••••0000",
					],
					[
						"shopper-bad",
						hashContactValue("person1@example.com"),
						"p***1@example.com",
						null,
						null,
					],
					[
						"shopper-good-2",
						hashContactValue("person2@example.com"),
						"p***2@example.com",
						hashContactValue(phones["shopper-good-2"]),
						"+5511••••0000",
					],
				]);
			}
			const written = JSON.stringify([inserted, patchedBodies]);
			expect(written).not.toContain(badCipher);
			expect(written).not.toContain(phones["shopper-bad"]);

			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn).toHaveBeenCalledWith("reengagement_sync_pii_decrypt_failed", {
				table: "shoppers",
				row_id: "shopper-bad",
			});
			const logged = JSON.stringify(warn.mock.calls);
			expect(logged).not.toContain(badCipher);
			expect(logged).not.toContain(phones["shopper-bad"]);
			expect(logged).not.toContain(phones["shopper-good-1"]);
		},
	);
});
