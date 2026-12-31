import crypto from "node:crypto";
import { decryptPiiNode as decryptSharedPiiNode } from "./reengagement-crypto.js";

function getSupabaseConfig() {
	const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "")
		.trim()
		.replace(/\/$/, "");
	const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
	return { url, key };
}

function getContactHashSecret() {
	return String(
		process.env.OMAFIT_CONTACT_HASH_SECRET ||
			process.env.OMAFIT_EDGE_SECRET ||
			process.env.SUPABASE_SERVICE_ROLE_KEY ||
			"",
	).trim();
}

export function normalizePhoneE164(raw) {
	const digits = String(raw || "").replace(/[^\d+]/g, "");
	if (!digits) return "";
	if (digits.startsWith("+")) {
		const cleaned = `+${digits.slice(1).replace(/\D/g, "")}`;
		return cleaned.length >= 9 && cleaned.length <= 16 ? cleaned : "";
	}
	const onlyDigits = digits.replace(/\D/g, "");
	return onlyDigits.length >= 8 && onlyDigits.length <= 15 ? `+${onlyDigits}` : "";
}

export function maskPhone(phone) {
	const clean = normalizePhoneE164(phone);
	if (!clean) return "";
	if (clean.length <= 6) return `${clean.slice(0, 2)}***`;
	return `${clean.slice(0, 5)}••••${clean.slice(-4)}`;
}

export function maskEmail(email) {
	const normalized = String(email || "").trim().toLowerCase();
	if (!normalized || !normalized.includes("@")) return "";
	const [local, domain] = normalized.split("@");
	if (!local || !domain) return "";
	const head = local.slice(0, 1);
	const tail = local.length > 2 ? local.slice(-1) : "";
	return `${head}***${tail}@${domain}`;
}

export function hashContactValue(value) {
	const normalized = String(value || "").trim().toLowerCase();
	if (!normalized) return "";
	const secret = getContactHashSecret();
	if (!secret) return "";
	return crypto.createHmac("sha256", secret).update(normalized, "utf8").digest("hex");
}

export function decryptPiiNode(encrypted) {
	const text = String(encrypted || "").trim();
	if (!text) return "";
	const decrypted = decryptSharedPiiNode(text);
	return decrypted == null ? "" : String(decrypted);
}

function normalizeStoreKey(raw) {
	return String(raw || "")
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, "")
		.replace(/\/.*$/, "");
}

function matchShopperByDeviceTimestamp(tryonAtIso, deviceRows, toleranceMs = 15 * 60 * 1000) {
	const t = Date.parse(String(tryonAtIso || ""));
	if (!Number.isFinite(t) || !Array.isArray(deviceRows) || !deviceRows.length) return null;
	let best = null;
	let bestDiff = Infinity;
	for (const d of deviceRows) {
		if (!d?.shopper_id || !d?.linked_at) continue;
		const dt = Date.parse(String(d.linked_at));
		if (!Number.isFinite(dt)) continue;
		const diff = Math.abs(dt - t);
		if (diff <= toleranceMs && diff < bestDiff) {
			best = d.shopper_id;
			bestDiff = diff;
		}
	}
	return best;
}

/**
 * Materializes completed Nuvemshop try-ons with shopper contacts (email / WhatsApp)
 * past the abandonment window into `abandoned_tryons`, and backfills `phone_masked`
 * + `contact_phone_hash` on existing rows whenever a shopper adds WhatsApp later.
 * Insert-only on conflict so existing `recovered` / `unsubscribed` statuses are preserved.
 */
export async function syncAbandonedTryonsForShop(
	storeKey,
	{ windowMinutes = 60, fetchImpl = globalThis.fetch, nowMs = Date.now() } = {},
) {
	const shop = normalizeStoreKey(storeKey);
	if (!shop) return { inserted: 0, backfilled: 0 };

	const { url, key } = getSupabaseConfig();
	if (!url || !key) return { inserted: 0, backfilled: 0 };

	const sb = (path, { method = "GET", body, prefer } = {}) => {
		const headers = {
			apikey: key,
			Authorization: `Bearer ${key}`,
			"Content-Type": "application/json",
		};
		if (prefer) headers.Prefer = prefer;
		return fetchImpl(`${url}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	};

	const readJson = async (res) => {
		if (!res || !res.ok) return [];
		const txt = await res.text();
		if (!txt) return [];
		try {
			return JSON.parse(txt);
		} catch {
			return [];
		}
	};

	const effectiveMinutes = Math.max(5, Number(windowMinutes) || 60);
	const cutoffIso = new Date(nowMs - effectiveMinutes * 60 * 1000).toISOString();
	const lookbackIso = new Date(nowMs - 90 * 24 * 3600 * 1000).toISOString();

	const existingRows = await readJson(
		await sb(
			`/rest/v1/abandoned_tryons?shop_domain=eq.${encodeURIComponent(shop)}&select=id,tryon_session_id,shopper_id,contact_email_hash,contact_phone_hash,phone_masked&limit=500`,
		),
	);
	const existingSessionIds = new Set(existingRows.map((r) => r.tryon_session_id).filter(Boolean));
	const existingShopperIds = new Set(existingRows.map((r) => r.shopper_id).filter(Boolean));

	const deviceRows = await readJson(
		await sb(
			`/rest/v1/shopper_devices?shop_domain=eq.${encodeURIComponent(shop)}&select=shopper_id,device_id,linked_at&order=linked_at.desc&limit=200`,
		),
	);

	const saRows = await readJson(
		await sb(
			`/rest/v1/session_analytics?shop_domain=eq.${encodeURIComponent(shop)}&completed=eq.true&created_at=lte.${encodeURIComponent(cutoffIso)}&created_at=gte.${encodeURIComponent(lookbackIso)}&select=tryon_session_id,product_id,product_name,recommended_size,created_at&order=created_at.desc&limit=200`,
		),
	);

	const sessionIds = saRows.map((r) => r.tryon_session_id).filter(Boolean);
	let tsRows = [];
	if (sessionIds.length) {
		tsRows = await readJson(
			await sb(
				`/rest/v1/tryon_sessions?id=in.(${sessionIds.map(encodeURIComponent).join(",")})&select=id,shopper_id,customer_email,product_id,created_at`,
			),
		);
	}
	const tsById = new Map(tsRows.map((r) => [r.id, r]));

	const shopperIds = [
		...new Set([
			...tsRows.map((r) => r.shopper_id).filter(Boolean),
			...deviceRows.map((r) => r.shopper_id).filter(Boolean),
			...existingRows.filter((r) => r.shopper_id && !r.phone_masked).map((r) => r.shopper_id),
		]),
	];

	const shoppersById = new Map();
	if (shopperIds.length) {
		const shRows = await readJson(
			await sb(
				`/rest/v1/shoppers?id=in.(${shopperIds.map(encodeURIComponent).join(",")})&deleted_at=is.null&select=id,email,phone_e164_encrypted,phone_masked`,
			),
		);
		for (const s of shRows) shoppersById.set(s.id, s);
	}

	// Leave out phones that cannot be decrypted; keep the rest of the row. Log only the identifier.
	const undecryptableShoppers = new Set();
	for (const shopper of shoppersById.values()) {
		const encryptedPhone = String(shopper?.phone_e164_encrypted || "").trim();
		if (!encryptedPhone.startsWith("enc:v1:")) continue;
		let decrypted = null;
		try {
			decrypted = decryptSharedPiiNode(encryptedPhone);
		} catch {
			decrypted = null;
		}
		if (decrypted == null) {
			undecryptableShoppers.add(shopper.id);
			console.warn("reengagement_sync_pii_decrypt_failed", {
				table: "shoppers",
				row_id: shopper.id,
			});
		}
	}

	// Backfill phone_masked + contact_phone_hash on existing rows whose shopper later added WhatsApp
	let backfilled = 0;
	for (const row of existingRows) {
		if (!row?.id || !row?.shopper_id || row.phone_masked) continue;
		const shopper = shoppersById.get(row.shopper_id);
		if (!shopper || undecryptableShoppers.has(shopper.id)) continue;
		const decryptedPhone = shopper.phone_e164_encrypted
			? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
			: "";
		const phoneMasked = shopper.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);
		const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : row.contact_phone_hash || null;
		if (!phoneMasked) continue;
		const patchRes = await sb(`/rest/v1/abandoned_tryons?id=eq.${encodeURIComponent(row.id)}`, {
			method: "PATCH",
			body: {
				phone_masked: phoneMasked,
				...(phoneHash ? { contact_phone_hash: phoneHash } : {}),
			},
		}).catch(() => null);
		if (patchRes?.ok) backfilled += 1;
	}

	const toInsert = [];
	const matchedShoppersInBatch = new Set();

	for (const sa of saRows) {
		if (!sa?.tryon_session_id || existingSessionIds.has(sa.tryon_session_id)) continue;
		const ts = tsById.get(sa.tryon_session_id);
		if (!ts) continue;
		const tryonAt = sa.created_at || ts.created_at;
		const resolvedShopperId =
			ts.shopper_id || matchShopperByDeviceTimestamp(tryonAt, deviceRows) || null;
		const shopper = resolvedShopperId ? shoppersById.get(resolvedShopperId) : null;
		const phoneUnavailable = Boolean(shopper && undecryptableShoppers.has(shopper.id));
		const rawEmail = String(shopper?.email || ts.customer_email || "").trim().toLowerCase();
		const decryptedPhone =
			!phoneUnavailable && shopper?.phone_e164_encrypted
				? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
				: "";
		const emailHash = rawEmail ? hashContactValue(rawEmail) : null;
		const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : null;
		const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
		const phoneMasked = phoneUnavailable
			? null
			: shopper?.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);
		if (!emailMasked && !phoneMasked) continue;

		existingSessionIds.add(sa.tryon_session_id);
		if (resolvedShopperId) matchedShoppersInBatch.add(resolvedShopperId);

		toInsert.push({
			shop_domain: shop,
			tryon_session_id: sa.tryon_session_id,
			shopper_id: resolvedShopperId,
			contact_email_hash: emailHash,
			contact_phone_hash: phoneHash,
			email_masked: emailMasked,
			phone_masked: phoneMasked,
			product_id: sa.product_id || ts.product_id || null,
			product_title: sa.product_name || null,
			recommended_size: sa.recommended_size || null,
			tryon_at: tryonAt,
			status: "abandoned",
		});
	}

	for (const dev of deviceRows) {
		const sid = dev?.shopper_id;
		if (!sid || existingShopperIds.has(sid) || matchedShoppersInBatch.has(sid)) continue;
		if (dev.linked_at && String(dev.linked_at) > cutoffIso) continue;
		const shopper = shoppersById.get(sid);
		if (!shopper) continue;
		const phoneUnavailable = undecryptableShoppers.has(sid);
		const rawEmail = String(shopper.email || "").trim().toLowerCase();
		const decryptedPhone =
			!phoneUnavailable && shopper.phone_e164_encrypted
				? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
				: "";
		const emailHash = rawEmail ? hashContactValue(rawEmail) : null;
		const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : null;
		const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
		const phoneMasked = phoneUnavailable
			? null
			: shopper.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);
		if (!emailMasked && !phoneMasked) continue;

		matchedShoppersInBatch.add(sid);
		existingShopperIds.add(sid);

		toInsert.push({
			shop_domain: shop,
			tryon_session_id: null,
			shopper_id: sid,
			contact_email_hash: emailHash,
			contact_phone_hash: phoneHash,
			email_masked: emailMasked,
			phone_masked: phoneMasked,
			product_id: saRows[0]?.product_id || null,
			product_title: saRows[0]?.product_name || null,
			recommended_size: saRows[0]?.recommended_size || null,
			tryon_at: dev.linked_at || new Date(nowMs).toISOString(),
			status: "abandoned",
		});
	}

	let inserted = 0;
	if (toInsert.length) {
		const res = await sb(`/rest/v1/abandoned_tryons`, {
			method: "POST",
			prefer: "resolution=ignore-duplicates,return=minimal",
			body: toInsert,
		});
		if (res?.ok) inserted = toInsert.length;
	}

	return { inserted, backfilled };
}
