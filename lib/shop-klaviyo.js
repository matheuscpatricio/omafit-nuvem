import { testKlaviyoConnection } from "./klaviyo.js";
import { decryptPiiNode, encryptPiiNode } from "./reengagement-crypto.js";

const LEAD_LIMIT = 50;

async function sb(path, { method = "GET", body, prefer } = {}) {
	const url = String(
		process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
	).replace(/\/$/, "");
	const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
	if (!url || !key)
		throw Object.assign(new Error("service_missing"), {
			code: "service_missing",
		});
	const headers = { apikey: key, Authorization: `Bearer ${key}` };
	if (body !== undefined) headers["Content-Type"] = "application/json";
	if (prefer) headers.Prefer = prefer;
	return fetch(url + path, {
		method,
		headers,
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
}

async function readBody(response) {
	const text = await response.text();
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function failure(code) {
	return Object.assign(new Error(code), { code });
}

function requireShop(shop) {
	if (typeof shop !== "string" || !/^nuvemshop\/\d+$/.test(shop))
		throw failure("invalid_shop");
	return shop;
}

async function getConnection(shop) {
	const response = await sb(
		`/rest/v1/shop_klaviyo_connections?shop_domain=eq.${encodeURIComponent(requireShop(shop))}&select=shop_domain,private_api_key,list_id,enabled,account_name&limit=1`,
	);
	if (!response.ok) throw failure("load_failed");
	const body = await readBody(response);
	if (!Array.isArray(body)) throw failure("load_failed");
	return body[0] || null;
}

function readStoredKlaviyoKey(stored) {
	const value = String(stored || "").trim();
	if (!value) return "";
	if (!value.startsWith("enc:v1:")) return value;
	const decrypted = decryptPiiNode(value);
	return decrypted ? String(decrypted) : "";
}

function storedKlaviyoKeyForWrite(plain, existingStored) {
	const value = String(plain || "").trim();
	if (!value) return "";
	const existing = String(existingStored || "").trim();
	if (
		existing.startsWith("enc:v1:") &&
		readStoredKlaviyoKey(existing) === value
	) {
		return existing;
	}
	return encryptPiiNode(value) || "";
}

function adminSettings(row) {
	return row
		? {
				connected: true,
				enabled: row.enabled !== false,
				listId: row.list_id || "",
				keyLast4:
					readStoredKlaviyoKey(row.private_api_key).length >= 4
						? readStoredKlaviyoKey(row.private_api_key).slice(-4)
						: "",
				accountName: row.account_name || "",
			}
		: {
				connected: false,
				enabled: true,
				listId: "",
				keyLast4: "",
				accountName: "",
			};
}

function cleanListId(value) {
	const id = String(value || "").trim();
	if (id && !/^[A-Za-z0-9]{3,32}$/.test(id)) throw failure("invalid_list");
	return id;
}

export async function getKlaviyoAdminState(shop) {
	try {
		const connection = await getConnection(shop);
		const response = await sb(
			`/rest/v1/widget_email_leads?shop_domain=eq.${encodeURIComponent(shop)}&select=id,email,product_title,product_handle,product_url,klaviyo_status,created_at&order=created_at.desc&limit=${LEAD_LIMIT}`,
		);
		if (!response.ok) throw failure("load_failed");
		const leads = await readBody(response);
		if (!Array.isArray(leads)) throw failure("load_failed");
		return {
			ok: true,
			settings: adminSettings(connection),
			leads,
			leadsLimited: leads.length >= LEAD_LIMIT,
		};
	} catch (error) {
		return { ok: false, error: error?.code || "load_failed" };
	}
}

export async function saveKlaviyoSettings(
	shop,
	{ apiKey, listId, enabled } = {},
) {
	const existing = await getConnection(shop);
	const submittedKey = String(apiKey || "").trim();
	const key = submittedKey || readStoredKlaviyoKey(existing?.private_api_key);
	const list = cleanListId(listId);
	const active = Boolean(enabled);
	if (!active && !key) return { ok: true, accountName: "", enabled: false };
	if (active && !key) return { ok: false, error: "missing_key" };

	let accountName = existing?.account_name || "";
	if (active) {
		const tested = await testKlaviyoConnection(key, list);
		if (!tested.ok) return { ok: false, error: tested.error || "invalid_key" };
		accountName = tested.accountName || accountName;
	}
	if (
		key &&
		!storedKlaviyoKeyForWrite(
			key,
			submittedKey ? "" : existing?.private_api_key,
		)
	) {
		return { ok: false, error: "save_failed" };
	}
	const response = await sb(
		"/rest/v1/shop_klaviyo_connections?on_conflict=shop_domain",
		{
			method: "POST",
			prefer: "resolution=merge-duplicates,return=minimal",
			body: {
				shop_domain: shop,
				private_api_key: storedKlaviyoKeyForWrite(
					key,
					submittedKey ? "" : existing?.private_api_key,
				),
				list_id: list || null,
				enabled: active,
				account_name: accountName || null,
				updated_at: new Date().toISOString(),
			},
		},
	);
	if (!response.ok) return { ok: false, error: "save_failed" };
	return { ok: true, accountName, enabled: active };
}

export async function testStoredOrNewKlaviyo(shop, { apiKey, listId } = {}) {
	const existing = await getConnection(shop);
	const key =
		String(apiKey || "").trim() ||
		readStoredKlaviyoKey(existing?.private_api_key);
	if (!key) return { ok: false, error: "missing_key" };
	return testKlaviyoConnection(key, cleanListId(listId));
}

// Chamado somente dentro da rota autenticada de recuperação.
export async function handleKlaviyoAdminRequest({
	method,
	pathname,
	storeKey,
	readBody: read,
}) {
	try {
		let result;
		if (method === "GET" && pathname === "/api/reengagement/klaviyo") {
			result = await getKlaviyoAdminState(storeKey);
			return { status: result.ok ? 200 : 503, body: result };
		}
		if (
			method === "POST" &&
			(pathname === "/api/reengagement/klaviyo" ||
				pathname === "/api/reengagement/klaviyo/test")
		) {
			const payload = (await read()) || {};
			const input = {
				apiKey: String(payload.apiKey || ""),
				listId: String(payload.listId || ""),
				enabled: payload.enabled === true,
			};
			result =
				pathname === "/api/reengagement/klaviyo/test"
					? await testStoredOrNewKlaviyo(storeKey, input)
					: await saveKlaviyoSettings(storeKey, input);
			return { status: result.ok ? 200 : 400, body: result };
		}
		return { status: 405, body: { ok: false, error: "method_not_allowed" } };
	} catch (error) {
		const code = error?.code;
		return {
			status: code === "invalid_list" ? 400 : 500,
			body: {
				ok: false,
				error: ["invalid_list", "invalid_shop"].includes(code)
					? code
					: "save_failed",
			},
		};
	}
}
