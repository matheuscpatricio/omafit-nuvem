import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAdminApiRoute } from "./admin-route-auth.js";
import { handleStoreRedact } from "./compliance.js";
import { decryptPiiNode } from "./reengagement-crypto.js";
import { handleKlaviyoAdminRequest } from "./shop-klaviyo.js";

let connections;
let leads;
let calls;
let invalidKey;
let missingList;
let failDatabase;
const secret = "pk_test_private_key_1234";

const json = (data, status = 200) =>
	new Response(data === null ? null : JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});

async function call(method, payload, test = false, storeKey = "nuvemshop/123") {
	return handleKlaviyoAdminRequest({
		method,
		pathname: `/api/reengagement/klaviyo${test ? "/test" : ""}`,
		storeKey,
		readBody: async () => payload,
	});
}

beforeEach(() => {
	vi.stubEnv("SUPABASE_URL", "https://mock.supabase.local");
	vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "mock-service-role-key");
	vi.stubEnv(
		"OMAFIT_PII_ENCRYPTION_KEY",
		Buffer.alloc(32, 7).toString("base64"),
	);
	connections = new Map([
		[
			"nuvemshop/999",
			{
				shop_domain: "nuvemshop/999",
				private_api_key: "pk_other_store_9999",
				list_id: "OTHER",
				enabled: true,
				account_name: "Other",
			},
		],
	]);
	leads = [
		{
			id: "1",
			shop_domain: "nuvemshop/123",
			email: "ana@example.com",
			product_title: "Vestido",
			klaviyo_status: "synced",
			created_at: "2026-12-30T10:00:00Z",
		},
		{
			id: "2",
			shop_domain: "nuvemshop/999",
			email: "other@example.com",
			klaviyo_status: "synced",
		},
	];
	calls = [];
	invalidKey = false;
	missingList = false;
	failDatabase = false;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input, init = {}) => {
			const url = new URL(String(input));
			const body = init.body ? JSON.parse(init.body) : undefined;
			calls.push({
				url,
				method: init.method || "GET",
				body,
				headers: init.headers,
			});
			if (url.origin === "https://a.klaviyo.com") {
				if (invalidKey) return json({ errors: [{ detail: "invalid" }] }, 401);
				if (url.pathname === "/api/accounts/") {
					return json({
						data: [
							{
								attributes: {
									contact_information: { organization_name: "Loja Exemplo" },
								},
							},
						],
					});
				}
				if (url.pathname.startsWith("/api/lists/")) {
					return missingList ? json({}, 404) : json({ data: {} });
				}
			}
			if (url.origin === "https://mock.supabase.local") {
				if (failDatabase)
					return json({ message: "internal database error" }, 500);
				const shop = String(url.searchParams.get("shop_domain") || "").replace(
					/^eq\./,
					"",
				);
				if (url.pathname === "/rest/v1/shop_klaviyo_connections") {
					if (init.method === "POST") {
						connections.set(body.shop_domain, body);
						return new Response(null, { status: 204 });
					}
					return json(connections.has(shop) ? [connections.get(shop)] : []);
				}
				if (url.pathname === "/rest/v1/widget_email_leads") {
					return json(
						leads
							.filter((lead) => lead.shop_domain === shop)
							.slice(0, Number(url.searchParams.get("limit"))),
					);
				}
			}
			throw new Error("Unexpected request");
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const writes = () => calls.filter((c) => c.method === "POST");

describe("Klaviyo na Nuvemshop", () => {
	it("salva após verificar a conta e a lista e retorna somente o final da chave", async () => {
		const saved = await call("POST", {
			apiKey: secret,
			listId: "ABC123",
			enabled: true,
			shop_domain: "nuvemshop/999",
			storeKey: "nuvemshop/999",
		});
		expect(saved.status).toBe(200);
		expect(connections.get("nuvemshop/123")).toMatchObject({
			private_api_key: expect.stringMatching(/^enc:v1:/),
			list_id: "ABC123",
			enabled: true,
			account_name: "Loja Exemplo",
		});
		expect(connections.get("nuvemshop/999").account_name).toBe("Other");
		const stored = connections.get("nuvemshop/123").private_api_key;
		expect(stored.split(":")).toHaveLength(3);
		expect(decryptPiiNode(stored)).toBe(secret);
		expect(stored).not.toContain(secret);

		const loaded = await call("GET");
		expect(loaded.status).toBe(200);
		expect(loaded.body.settings).toEqual({
			connected: true,
			enabled: true,
			listId: "ABC123",
			keyLast4: "1234",
			accountName: "Loja Exemplo",
		});
		expect(loaded.body.leads.map((l) => l.email)).toEqual(["ana@example.com"]);
		expect(JSON.stringify([saved, loaded])).not.toContain(secret);
		expect(JSON.stringify([saved, loaded])).not.toContain(stored);
		expect(loaded.body.settings.private_api_key).toBeUndefined();
	});

	it("testa chave nova ou salva sem gravar nada", async () => {
		const first = await call(
			"POST",
			{ apiKey: secret, listId: "ABC123" },
			true,
		);
		expect(first).toEqual({
			status: 200,
			body: { ok: true, accountName: "Loja Exemplo" },
		});
		expect(writes()).toHaveLength(0);
		await call("POST", { apiKey: secret, listId: "", enabled: true });
		calls = [];
		const second = await call("POST", { apiKey: "", listId: "" }, true);
		expect(second.status).toBe(200);
		expect(writes()).toHaveLength(0);
		expect(
			calls.find((c) => c.url.origin === "https://a.klaviyo.com").headers
				.Authorization,
		).toBe(`Klaviyo-API-Key ${secret}`);
	});

	it("mantém a chave salva quando o campo fica vazio e permite desativar", async () => {
		await call("POST", { apiKey: secret, listId: "ABC123", enabled: true });
		await call("POST", { apiKey: "", listId: "XYZ789", enabled: true });
		expect(connections.get("nuvemshop/123")).toMatchObject({
			private_api_key: expect.stringMatching(/^enc:v1:/),
			list_id: "XYZ789",
			enabled: true,
		});
		invalidKey = true;
		calls = [];
		const disabled = await call("POST", {
			apiKey: "",
			listId: "XYZ789",
			enabled: false,
		});
		expect(disabled.status).toBe(200);
		expect(connections.get("nuvemshop/123")).toMatchObject({
			private_api_key: expect.stringMatching(/^enc:v1:/),
			enabled: false,
		});
		expect(calls.some((c) => c.url.origin === "https://a.klaviyo.com")).toBe(
			false,
		);
	});

	it("não salva chave ou lista inválida", async () => {
		expect((await call("POST", { enabled: true })).body.error).toBe(
			"missing_key",
		);
		expect(
			(await call("POST", { apiKey: secret, listId: "../x", enabled: true }))
				.body.error,
		).toBe("invalid_list");
		missingList = true;
		expect(
			(await call("POST", { apiKey: secret, listId: "ABC123", enabled: true }))
				.body.error,
		).toBe("invalid_list");
		invalidKey = true;
		expect(
			(await call("POST", { apiKey: secret, enabled: true })).body.error,
		).toBe("invalid_key");
		expect(writes()).toHaveLength(0);
	});

	it("lista no máximo os 50 e-mails mais recentes da própria loja", async () => {
		leads = Array.from({ length: 60 }, (_, i) => ({
			id: String(i),
			shop_domain: "nuvemshop/123",
			email: `cliente${i}@example.com`,
		}));
		const result = await call("GET");
		expect(result.body.leads).toHaveLength(50);
		expect(result.body.leadsLimited).toBe(true);
		const query = calls.find((c) =>
			c.url.pathname.endsWith("widget_email_leads"),
		).url.searchParams;
		expect(query.get("order")).toBe("created_at.desc");
		expect(query.get("shop_domain")).toBe("eq.nuvemshop/123");
	});

	it("informa falha de carregamento sem expor detalhes internos", async () => {
		failDatabase = true;
		const result = await call("GET");
		expect(result.status).toBe(503);
		expect(result.body).toEqual({ ok: false, error: "load_failed" });
	});

	it("exige autenticação administrativa e usa a loja da sessão", async () => {
		expect(isAdminApiRoute("/api/reengagement/klaviyo", "GET")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement/klaviyo", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement/klaviyo/test", "POST")).toBe(
			true,
		);
		const source = readFileSync(
			new URL("../server.js", import.meta.url),
			"utf8",
		);
		const start = source.indexOf(
			'if (pathname === "/api/reengagement" || pathname.startsWith("/api/reengagement/"))',
		);
		const end = source.indexOf(
			'pathname === "/api/reengagement/klaviyo"',
			start,
		);
		expect(start).toBeGreaterThan(0);
		expect(end).toBeGreaterThan(start);
		const guard = source.slice(start, end);
		expect(guard).toContain("if (!session || !storeContext.storeId)");
		expect(guard).toContain("if (!allowed)");

		const handler = source.slice(
			start,
			source.indexOf(
				'if (method === "GET" && (pathname === "/api/reengagement"',
				end,
			),
		);
		const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
		const run = new AsyncFunction(
			"ctx",
			`const { pathname, method, session, storeContext, sendJson, res, req, readJsonBody, handleKlaviyoAdminRequest, loadLegacyShopRecord, getCanonicalShopKey, isWhatsappPilotRestrictionActive, isStoreWhatsappPilotAllowed, whatsappMarketingAccessDeniedHint } = ctx;\n${handler}\n} catch(e) { throw e; } }\n`,
		);
		const responses = [];
		const context = {
			pathname: "/api/reengagement/klaviyo",
			method: "GET",
			session: null,
			storeContext: { storeId: "123" },
			sendJson: (_res, status, body) => responses.push({ status, body }),
			res: {},
			req: {},
			readJsonBody: async () => ({}),
			handleKlaviyoAdminRequest,
			loadLegacyShopRecord: async () => ({}),
			getCanonicalShopKey: (id) => `nuvemshop/${id}`,
			isWhatsappPilotRestrictionActive: () => true,
			isStoreWhatsappPilotAllowed: () => true,
			whatsappMarketingAccessDeniedHint: () => "",
		};
		expect(handler).toContain("storeKey,");
		await run(context);
		expect(responses.pop().status).toBe(401);
		await run({
			...context,
			session: {},
			isStoreWhatsappPilotAllowed: () => false,
		});
		expect(responses.pop().status).toBe(403);
		expect(calls).toHaveLength(0);
		await run({ ...context, session: {} });
		expect(responses.pop()).toMatchObject({
			status: 200,
			body: { leads: [expect.objectContaining({ email: "ana@example.com" })] },
		});
	});

	it("apaga a integração quando a loja solicita exclusão dos dados", async () => {
		const queries = [];
		await handleStoreRedact({
			storeId: "123",
			shopKey: "nuvemshop/123",
			supabaseRequest: async () => null,
			supabaseDelete: async (q) => queries.push(q),
		});
		expect(queries).toContain(
			"shop_klaviyo_connections?shop_domain=eq.nuvemshop%2F123",
		);
		expect(queries).toContain(
			"widget_email_leads?shop_domain=eq.nuvemshop%2F123",
		);
	});
});
