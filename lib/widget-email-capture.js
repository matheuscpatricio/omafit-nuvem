import { decryptPiiNode } from "./reengagement-crypto.js";
import { pushEmailToKlaviyo } from "./klaviyo.js";

const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SHOP_WINDOW_MS = 60_000;
const SHOP_LIMIT = 20;
const IP_WINDOW_MS = 60_000;
const IP_LIMIT = 10;
const RESEND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const hits = new Map();
const usedSessions = new Map();

function takeRateLimit(key, limit, windowMs, now) {
	const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
	if (list.length >= limit) {
		hits.set(key, list);
		return false;
	}
	list.push(now);
	hits.set(key, list);
	return true;
}

export function resetEmailCaptureRateLimits() {
	hits.clear();
	usedSessions.clear();
}

export function normalizeCaptureEmail(value) {
	return String(value || "").trim().toLowerCase();
}

export function isValidCaptureEmail(value) {
	const email = normalizeCaptureEmail(value);
	return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function clip(value, max) {
	return String(value || "").trim().slice(0, max);
}

function safeHttpUrl(value) {
	const raw = String(value || "").trim();
	if (!raw) return "";
	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:") return "";
		url.hash = "";
		return url.toString().slice(0, 500);
	} catch {
		return "";
	}
}

function readStoredKlaviyoKey(stored) {
	const value = String(stored || "").trim();
	if (!value) return "";
	if (!value.startsWith("enc:v1:")) return "";
	const decrypted = decryptPiiNode(value);
	return decrypted ? String(decrypted) : "";
}

/**
 * deps:
 *  findWidgetKey(publicId) -> { shop_domain, domain, is_active } | null
 *  resolveShopForPublicId(row) -> "nuvemshop/<id>" | ""
 *  isCaptureEnabled(shop) -> boolean
 *  getConnection(shop) -> row | null
 *  countRecentLeads(shop, sinceIso) -> number
 *  findLead(shop, email, handle) -> row | null
 *  saveLead(lead) -> void
 *  pushEmail(args) -> { ok, error?, listWarning? }
 */
export async function handleEmailCapture(payload, { ip = "", deps, now = Date.now() } = {}) {
	const shopDomain = String(payload.shop_domain || "").trim();
	const publicId = String(payload.public_id || "").trim();
	if (!/^nuvemshop\/\d+$/.test(shopDomain) || !/^wgt_pub_[a-zA-Z0-9]+$/.test(publicId)) {
		return { status: 401, body: { ok: false, error: "unauthorized" } };
	}

	if (!takeRateLimit(`ip:${ip || "unknown"}`, IP_LIMIT, IP_WINDOW_MS, now) ||
		!takeRateLimit(`shop:${shopDomain}`, SHOP_LIMIT, SHOP_WINDOW_MS, now)) {
		return { status: 429, body: { ok: false, error: "rate_limited" } };
	}

	const keyRow = await deps.findWidgetKey(publicId);
	if (!keyRow || keyRow.is_active === false) {
		return { status: 401, body: { ok: false, error: "unauthorized" } };
	}
	const boundShop = await deps.resolveShopForPublicId(keyRow);
	if (boundShop !== shopDomain) {
		return { status: 401, body: { ok: false, error: "unauthorized" } };
	}


	const session = await resolveTryonSession(payload, deps);
	if (!session) return { status: 403, body: { ok: false, error: "session_required" } };
	const sessionPublicId = String(session.public_id || "").trim();
	if (!sessionPublicId || sessionPublicId !== publicId) {
		return { status: 403, body: { ok: false, error: "session_required" } };
	}
	const created = Date.parse(session.created_at || "");
	if (!Number.isFinite(created) || now - created > SESSION_MAX_AGE_MS || created - now > 5 * 60 * 1000) {
		return { status: 403, body: { ok: false, error: "session_expired" } };
	}
	const prior = usedSessions.has(session.id) || (await deps.findLeadBySession(session.id));
	if (prior) return { status: 409, body: { ok: false, error: "session_used" } };

	if (String(payload.company || "").trim()) {
		return { status: 200, body: { ok: true, duplicate: true } };
	}

	const email = normalizeCaptureEmail(payload.email);
	if (!isValidCaptureEmail(email)) {
		return { status: 400, body: { ok: false, error: "invalid_email" } };
	}
	if (payload.consent !== true) {
		return { status: 400, body: { ok: false, error: "consent_required" } };
	}

	const enabled = await deps.isCaptureEnabled(shopDomain);
	if (!enabled) return { status: 403, body: { ok: false, error: "not_enabled" } };

	const handle = clip(payload.product_handle || payload.productHandle, 200);
	const title = clip(payload.product_title || payload.productTitle, 200);
	const url = safeHttpUrl(payload.product_url || payload.productUrl);

	const since = new Date(now - SHOP_WINDOW_MS).toISOString();
	const recent = await deps.countRecentLeads(shopDomain, since);
	if (recent >= SHOP_LIMIT) return { status: 429, body: { ok: false, error: "rate_limited" } };

	const existing = await deps.findLead(shopDomain, email, handle);
	if (
		existing?.klaviyo_status === "synced" &&
		existing.updated_at &&
		now - Date.parse(existing.updated_at) < RESEND_AFTER_MS
	) {
		return { status: 200, body: { ok: true, duplicate: true } };
	}

	let connection = null;
	try {
		connection = await deps.getConnection(shopDomain);
	} catch {
		connection = null;
	}

	let klaviyoStatus = "stored";
	let klaviyoError = null;
	const storedKey = connection ? readStoredKlaviyoKey(connection.private_api_key) : "";
	if (connection?.enabled && storedKey) {
		let pushed;
		try {
			pushed = await (deps.pushEmail || pushEmailToKlaviyo)({
				apiKey: storedKey,
				listId: connection.list_id,
				email,
				productTitle: title,
				productUrl: url,
				productHandle: handle,
				shopDomain,
			});
		} catch {
			pushed = { ok: false, error: "klaviyo_unreachable" };
		}
		klaviyoStatus = pushed?.ok ? "synced" : "error";
		klaviyoError = pushed?.ok ? pushed.listWarning || null : String(pushed?.error || "klaviyo_rejected").slice(0, 200);
	} else if (connection?.enabled && connection.private_api_key && !storedKey) {
		klaviyoStatus = "error";
		klaviyoError = "klaviyo_key_unavailable";
	}

	const stamp = new Date(now).toISOString();
	try {
		await deps.saveLead({
			shop_domain: shopDomain,
			email,
			product_handle: handle,
			product_title: title || null,
			product_url: url || null,
			klaviyo_status: klaviyoStatus,
			klaviyo_error: klaviyoError,
			updated_at: stamp,
			tryon_session_id: session.id,
		});
		usedSessions.set(session.id, now);
	} catch (error) {
		if (error && (error.code === "session_used" || error.code === "23505")) {
			return { status: 409, body: { ok: false, error: "session_used" } };
		}
		return { status: 500, body: { ok: false, error: "save_failed" } };
	}

	return { status: 200, body: { ok: true } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveTryonSession(payload, deps) {
	const sessionId = String(payload?.tryon_session_id || payload?.tryonSessionId || "").trim();
	const predictionId = String(payload?.prediction_id || payload?.predictionId || "").trim();
	if (sessionId && UUID_RE.test(sessionId)) {
		const row = await deps.findTryonSessionById(sessionId);
		if (row?.id) return row;
	}
	if (predictionId && predictionId.length <= 200) {
		const row = await deps.findTryonSessionByPrediction(predictionId);
		if (row?.id) return row;
	}
	return null;
}
