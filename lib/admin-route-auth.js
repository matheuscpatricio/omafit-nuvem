import { createHmac, timingSafeEqual } from "crypto";

const ADMIN_PATHS = new Set([
	"/api/admin/context",
	"/api/admin/sync",
	"/api/products",
	"/api/widget-keys/reactivate",
	"/api/analytics/orders",
	"/api/collections",
	"/api/widget-config",
	"/api/widget/hero-background-upload",
	"/api/widget/logo-upload",
	"/api/billing/debug",
	"/api/billing",
	"/api/billing/plan",
	"/api/billing/checkout",
	"/api/billing/portal",
	"/api/analytics/summary",
	"/api/homologacao/readiness",
]);

export function isAdminApiRoute(pathname, method = "GET") {
	if (pathname === "/api/whatsapp/bill-pending") return false;
	if (String(pathname || "").startsWith("/api/whatsapp/")) return true;
	if (pathname === "/api/reengagement/auto-dispatch") return false;
	if (pathname === "/api/reengagement" || String(pathname || "").startsWith("/api/reengagement/")) {
		return true;
	}
	if (pathname === "/api/size-charts" && String(method || "GET").toUpperCase() === "POST") {
		return true;
	}
	return ADMIN_PATHS.has(pathname);
}

export function readBearerToken(headerValue) {
	const match = /^Bearer\s+(\S+)\s*$/i.exec(String(headerValue || ""));
	return match ? match[1] : "";
}

function decodeBase64Url(value) {
	const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
	const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
	return Buffer.from(normalized + pad, "base64");
}

function safeEqual(left, right) {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

export function verifyNuvemshopSessionToken(token, secret, nowMs = Date.now()) {
	const normalizedSecret = String(secret || "");
	const normalizedToken = String(token || "").trim();
	if (!normalizedSecret || !normalizedToken) return { ok: false, reason: "missing" };
	if (normalizedToken.length > 8192) return { ok: false, reason: "malformed" };
	const parts = normalizedToken.split(".");
	if (parts.length !== 3 || parts.some((part) => !part)) {
		return { ok: false, reason: "malformed" };
	}
	const [headerPart, payloadPart, signaturePart] = parts;
	let header;
	let payload;
	try {
		header = JSON.parse(decodeBase64Url(headerPart).toString("utf8"));
		payload = JSON.parse(decodeBase64Url(payloadPart).toString("utf8"));
	} catch (_error) {
		return { ok: false, reason: "malformed" };
	}
	if (!header || header.alg !== "HS256" || !payload || typeof payload !== "object") {
		return { ok: false, reason: "alg" };
	}
	const expected = createHmac("sha256", normalizedSecret)
		.update(`${headerPart}.${payloadPart}`)
		.digest();
	let actual;
	try {
		actual = decodeBase64Url(signaturePart);
	} catch (_error) {
		return { ok: false, reason: "malformed" };
	}
	if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
		return { ok: false, reason: "signature" };
	}

	const exp = Number(payload.exp);
	if (!Number.isFinite(exp)) return { ok: false, reason: "expired" };
	if (exp * 1000 + 30_000 <= nowMs) return { ok: false, reason: "expired" };
	const nbf = Number(payload.nbf);
	if (Number.isFinite(nbf) && nbf * 1000 > nowMs + 60_000) {
		return { ok: false, reason: "nbf" };
	}
	const storeId = String(payload.storeId ?? payload.store_id ?? "").trim();
	if (!/^\d+$/.test(storeId)) return { ok: false, reason: "store" };
	return { ok: true, storeId };
}

export function verifyNuvemshopSessionTokenWithSecrets(token, secrets, nowMs = Date.now()) {
	const uniqueSecrets = Array.from(
		new Set((Array.isArray(secrets) ? secrets : [secrets]).map((value) => String(value || "").trim()).filter(Boolean)),
	);
	if (!uniqueSecrets.length) return { ok: false, reason: "missing" };
	let last = { ok: false, reason: "signature" };
	for (const secret of uniqueSecrets) {
		const result = verifyNuvemshopSessionToken(token, secret, nowMs);
		if (result.ok) return result;
		if (result.reason !== "signature" && result.reason !== "missing") return result;
		last = result;
	}
	return last;
}

export function authorizeAdminRequest({
	authorizationHeader,
	requestedStoreId = "",
	secrets,
	nowMs,
}) {
	const verified = verifyNuvemshopSessionTokenWithSecrets(
		readBearerToken(authorizationHeader),
		secrets,
		nowMs,
	);
	if (!verified.ok) return { ok: false, status: 401, error: "unauthorized" };
	const requested = String(requestedStoreId || "").trim();
	if (requested && requested !== verified.storeId) {
		return { ok: false, status: 403, error: "store_mismatch" };
	}
	return { ok: true, storeId: verified.storeId };
}

export function omitCredentialFields(record) {
	if (!record || typeof record !== "object") return record;
	const copy = { ...record };
	delete copy.access_token;
	delete copy.accessToken;
	delete copy.token;
	delete copy.client_secret;
	return copy;
}

export function toPublicSession(session) {
	if (!session) return null;
	const store = session.store && typeof session.store === "object" ? session.store : null;
	return {
		storeId: session.storeId || null,
		lastSyncAt: session.lastSyncAt || null,
		webhooksSyncedAt: session.webhooksSyncedAt || null,
		store: store
			? {
					id: store.id || session.storeId || null,
					name: store.name || "",
					url: store.url || "",
					language: store.language || "",
					currency: store.currency || "",
					country: store.country || "",
				}
			: null,
	};
}

export function isCronRequestAuthorized(secret, authorizationHeader) {
	const expected = String(secret || "").trim();
	if (!expected) {
		return { ok: false, status: 503, error: "WHATSAPP_CRON_SECRET is required" };
	}
	const presented = readBearerToken(authorizationHeader);
	if (!presented || !safeEqual(presented, expected)) {
		return { ok: false, status: 401, error: "Unauthorized" };
	}
	return { ok: true };
}

export function isSafeStoreHostname(value) {
	const host = String(value || "").trim().toLowerCase();
	if (!host || host.length > 253) return false;
	if (host.includes("://") || host.includes("/") || host.includes("@") || host.includes("\\")) {
		return false;
	}
	return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
		host,
	);
}
