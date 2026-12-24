import crypto from "node:crypto";

function getProxySecret(secretOverride) {
	return String(secretOverride ?? process.env.OMAFIT_WHATSAPP_PROXY_SECRET ?? "").trim();
}

function readHeader(headers, name) {
	if (!headers) return "";
	if (typeof headers.get === "function") {
		return String(headers.get(name) || "").trim();
	}
	const lower = name.toLowerCase();
	const val = headers[lower] ?? headers[name];
	return String(Array.isArray(val) ? val[0] : val || "").trim();
}

export function signWhatsappProxyRequest({
	method,
	pathname,
	body = "",
	timestamp = Date.now(),
	secret,
}) {
	const proxySecret = getProxySecret(secret);
	if (!proxySecret) {
		throw new Error(
			"WhatsApp Marketing indisponivel: configure OMAFIT_WHATSAPP_PROXY_SECRET no servidor (mesmo valor no Supabase).",
		);
	}
	const payload = `${timestamp}.${method}.${pathname}.${body}`;
	const signature = crypto.createHmac("sha256", proxySecret).update(payload).digest("hex");
	return { timestamp: String(timestamp), signature };
}

export function verifyWhatsappProxyRequest({
	method,
	pathname,
	bodyText = "",
	headers,
	secret,
	now = Date.now(),
}) {
	const proxySecret = getProxySecret(secret);
	if (!proxySecret) {
		return { ok: false, status: 500, error: "OMAFIT_WHATSAPP_PROXY_SECRET is not configured" };
	}

	const platform = readHeader(headers, "X-Omafit-Store-Platform").toLowerCase();
	const storeKey = readHeader(headers, "X-Omafit-Store-Key");
	const signature = readHeader(headers, "X-Omafit-Proxy-Signature");
	const timestamp = readHeader(headers, "X-Omafit-Proxy-Timestamp");

	if (platform !== "shopify" && platform !== "nuvemshop") {
		return { ok: false, status: 401, error: "Invalid store platform" };
	}
	if (!storeKey) {
		return { ok: false, status: 401, error: "Missing store key" };
	}
	if (!signature || !timestamp) {
		return { ok: false, status: 401, error: "Missing proxy signature" };
	}

	const ts = Number(timestamp);
	if (!Number.isFinite(ts) || Math.abs(now - ts) > 5 * 60 * 1000) {
		return { ok: false, status: 401, error: "Signature expired" };
	}

	const payload = `${timestamp}.${method}.${pathname}.${bodyText}`;
	const expected = crypto.createHmac("sha256", proxySecret).update(payload).digest("hex");
	const bufA = Buffer.from(expected, "utf8");
	const bufB = Buffer.from(signature, "utf8");
	if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
		return { ok: false, status: 403, error: "Invalid signature" };
	}

	return {
		ok: true,
		store: {
			store_platform: platform,
			store_key: storeKey,
		},
	};
}

export async function forwardWhatsappAdminRequest({
	storeKey,
	method,
	pathname,
	body,
}) {
	const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
	const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
	if (!supabaseUrl || !serviceKey) {
		throw new Error("Supabase not configured on server");
	}

	const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
	const url = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/whatsapp-admin${normalizedPath}`;
	const bodyText = body != null ? (typeof body === "string" ? body : JSON.stringify(body)) : "";
	const { timestamp, signature } = signWhatsappProxyRequest({
		method,
		pathname: `/whatsapp-admin${normalizedPath}`,
		body: bodyText,
	});

	const headers = {
		Authorization: `Bearer ${serviceKey}`,
		"Content-Type": "application/json",
		"X-Omafit-Store-Platform": "nuvemshop",
		"X-Omafit-Store-Key": storeKey,
		"X-Omafit-Proxy-Signature": signature,
		"X-Omafit-Proxy-Timestamp": timestamp,
	};

	const response = await fetch(url, {
		method,
		headers,
		body: method === "GET" || method === "HEAD" ? undefined : bodyText || undefined,
	});

	const text = await response.text();
	let json = {};
	try {
		json = text ? JSON.parse(text) : {};
	} catch {
		json = { error: text || "Invalid response" };
	}

	return { status: response.status, json };
}
