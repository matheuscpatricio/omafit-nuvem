import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
	authorizeAdminRequest,
	isAdminApiRoute,
	isCronRequestAuthorized,
	isSafeStoreHostname,
	toPublicSession,
	verifyNuvemshopSessionToken,
} from "./admin-route-auth.js";

const SECRET = "test-client-secret";

function signToken(payload, secret = SECRET, header = { alg: "HS256", typ: "JWT" }) {
	const headerPart = Buffer.from(JSON.stringify(header)).toString("base64url");
	const payloadPart = Buffer.from(JSON.stringify(payload)).toString("base64url");
	const signature = createHmac("sha256", secret)
		.update(`${headerPart}.${payloadPart}`)
		.digest("base64url");
	return `${headerPart}.${payloadPart}.${signature}`;
}

describe("isAdminApiRoute", () => {
	it("protege rotas do painel e da cobranca", () => {
		expect(isAdminApiRoute("/api/admin/sync", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/billing/portal", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/billing/debug", "GET")).toBe(true);
		expect(isAdminApiRoute("/api/widget-config", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/size-charts", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/whatsapp/connection", "GET")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement", "GET")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement/state", "GET")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement/settings", "POST")).toBe(true);
		expect(isAdminApiRoute("/api/reengagement/send", "POST")).toBe(true);
	});

	it("deixa a vitrine e o cron fora da sessao do painel", () => {
		expect(isAdminApiRoute("/api/storefront/widget-config", "GET")).toBe(false);
		expect(isAdminApiRoute("/api/size-charts", "GET")).toBe(false);
		expect(isAdminApiRoute("/api/widget/tryon", "POST")).toBe(false);
		expect(isAdminApiRoute("/api/webhooks/nuvemshop", "POST")).toBe(false);
		expect(isAdminApiRoute("/api/whatsapp/bill-pending", "POST")).toBe(false);
		expect(isAdminApiRoute("/api/reengagement/auto-dispatch", "POST")).toBe(false);
	});
});

describe("verifyNuvemshopSessionToken", () => {
	const now = 1_700_000_000_000;

	it("aceita um JWT HS256 da loja autenticada", () => {
		const token = signToken({ storeId: 6994912, exp: Math.floor(now / 1000) + 60 });
		expect(verifyNuvemshopSessionToken(token, SECRET, now)).toEqual({
			ok: true,
			storeId: "6994912",
		});
	});

	it("rejeita assinatura, algoritmo e loja ausente", () => {
		const token = signToken({ storeId: 12, exp: Math.floor(now / 1000) + 60 }, "outro");
		expect(verifyNuvemshopSessionToken(token, SECRET, now).ok).toBe(false);
		const none = signToken({ storeId: 12, exp: Math.floor(now / 1000) + 60 }, SECRET, {
			alg: "none",
			typ: "JWT",
		});
		expect(verifyNuvemshopSessionToken(none, SECRET, now).reason).toBe("alg");
		const missingStore = signToken({ exp: Math.floor(now / 1000) + 60 });
		expect(verifyNuvemshopSessionToken(missingStore, SECRET, now).reason).toBe("store");
	});

	it("rejeita token expirado", () => {
		const token = signToken({ storeId: "15", exp: Math.floor(now / 1000) - 120 });
		expect(verifyNuvemshopSessionToken(token, SECRET, now).reason).toBe("expired");
	});
});

describe("authorizeAdminRequest", () => {
	const now = 1_700_000_000_000;

	it("amarra a loja pedida ao token", () => {
		const token = signToken({ storeId: "42", exp: Math.floor(now / 1000) + 60 });
		expect(
			authorizeAdminRequest({
				authorizationHeader: `Bearer ${token}`,
				requestedStoreId: "42",
				secrets: [SECRET],
				nowMs: now,
			}),
		).toEqual({ ok: true, storeId: "42" });
		expect(
			authorizeAdminRequest({
				authorizationHeader: `Bearer ${token}`,
				requestedStoreId: "99",
				secrets: [SECRET],
				nowMs: now,
			}).status,
		).toBe(403);
	});
});

describe("isCronRequestAuthorized", () => {
	it("exige o segredo em qualquer ambiente", () => {
		expect(isCronRequestAuthorized("", "Bearer abc").status).toBe(503);
		expect(isCronRequestAuthorized("abc", "Bearer outro").status).toBe(401);
		expect(isCronRequestAuthorized("abc", "Bearer abc").ok).toBe(true);
	});
});

describe("toPublicSession", () => {
	it("nao devolve o token de acesso da loja", () => {
		const pub = toPublicSession({
			storeId: "7",
			accessToken: "secreto",
			scope: "read_products",
			lastSyncAt: "2026-12-01T00:00:00.000Z",
			store: { id: "7", name: "Loja", url: "loja.lojavirtualnuvem.com.br" },
		});
		expect(pub).not.toHaveProperty("accessToken");
		expect(pub).not.toHaveProperty("scope");
		expect(pub.storeId).toBe("7");
		expect(pub.store.url).toBe("loja.lojavirtualnuvem.com.br");
	});
});

describe("isSafeStoreHostname", () => {
	it("aceita dominio de loja e rejeita redirecionamento", () => {
		expect(isSafeStoreHostname("loja.lojavirtualnuvem.com.br")).toBe(true);
		expect(isSafeStoreHostname("evil.com/admin")).toBe(false);
		expect(isSafeStoreHostname("loja.com@evil.com")).toBe(false);
		expect(isSafeStoreHostname("")).toBe(false);
	});
});
