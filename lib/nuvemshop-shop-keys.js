/**
 * Chaves e filtros seguros para billing Nuvemshop.
 * Nunca usar domínio bare/URL de loja em shopify_shops — a tabela é compartilhada com Shopify.
 */

const NUVEMSHOP_STORES_SYNC_FIELDS = new Set([
	"plan",
	"billing_status",
	"images_included",
	"images_used_month",
	"currency",
	"is_active",
	"billing_mode",
	"pending_overage_amount",
	"pending_overage_units",
	"stripe_customer_id",
	"stripe_subscription_id",
	"stripe_payment_status",
]);

export function getCanonicalShopKey(storeId) {
	return `nuvemshop/${String(storeId || "").trim()}`;
}

export function isNuvemshopShopKey(domain) {
	return String(domain || "")
		.trim()
		.startsWith("nuvemshop/");
}

export function storeIdFromNuvemshopShopKey(shopDomain) {
	const value = String(shopDomain || "").trim();
	if (!value.startsWith("nuvemshop/")) return "";
	const id = value.slice("nuvemshop/".length).split(/[/?#]/)[0];
	return /^\d+$/.test(id) ? id : "";
}

/** A loja da sessão tem de ser a do shop_domain assinado. */
export function resolveCatalogStoreId(shopDomain, requestedStoreId = "") {
	const signedStoreId = storeIdFromNuvemshopShopKey(shopDomain);
	const requested = String(requestedStoreId || "").trim();
	if (!signedStoreId) return { ok: true, storeId: requested };
	if (requested && requested !== signedStoreId) {
		return { ok: false, storeId: signedStoreId };
	}
	return { ok: true, storeId: signedStoreId };
}

export function isShopifyDomain(domain) {
	const normalized = String(domain || "")
		.trim()
		.toLowerCase();
	return (
		normalized.endsWith(".myshopify.com") ||
		normalized.includes(".myshopify.com")
	);
}

/** Domínio seguro para PATCH/upsert de billing em shopify_shops (somente chaves Nuvemshop). */
export function isSafeNuvemshopBillingDomain(domain) {
	const value = String(domain || "").trim();
	if (!value || isShopifyDomain(value)) return false;
	return isNuvemshopShopKey(value);
}

/** Candidatos exclusivos para billing: apenas nuvemshop/{storeId}. */
export function buildNuvemshopOnlyShopDomainCandidates(
	storeId,
	shopRecord = null,
) {
	const shopKey = getCanonicalShopKey(storeId);
	const recordDomain = String(shopRecord?.shop_domain || "").trim();
	const candidates = [shopKey];
	if (recordDomain && isSafeNuvemshopBillingDomain(recordDomain)) {
		candidates.push(recordDomain);
	}
	return Array.from(new Set(candidates));
}

function buildNuvemshopStorePatch(patch) {
	const filtered = {};
	for (const [key, value] of Object.entries(patch || {})) {
		if (NUVEMSHOP_STORES_SYNC_FIELDS.has(key) && value !== undefined) {
			filtered[key] = value;
		}
	}
	return filtered;
}

/**
 * Sincroniza campos compatíveis de billing na tabela nuvemshop_stores.
 * Best-effort: nunca quebra o fluxo principal se a linha ainda não existir.
 */
export async function syncNuvemshopStoreBillingRow({
	supabaseRequest,
	storeId,
	patch,
}) {
	const numericStoreId = String(storeId || "").trim();
	if (!supabaseRequest || !/^\d+$/.test(numericStoreId)) {
		return { ok: false, row: null };
	}
	const filteredPatch = buildNuvemshopStorePatch(patch);
	if (Object.keys(filteredPatch).length === 0) {
		return { ok: true, row: null };
	}
	try {
		const response = await supabaseRequest(
			`nuvemshop_stores?store_id=eq.${encodeURIComponent(numericStoreId)}&select=*`,
			{
				method: "PATCH",
				headers: { Prefer: "return=representation" },
				body: JSON.stringify({
					...filteredPatch,
					updated_at: new Date().toISOString(),
				}),
			},
		);
		if (response.ok) {
			const rows = await response.json().catch(() => []);
			return {
				ok: Array.isArray(rows) && Boolean(rows[0]),
				row: Array.isArray(rows) ? rows[0] || null : null,
			};
		}
	} catch (_error) {
		// best-effort sync
	}
	return { ok: false, row: null };
}

/**
 * PATCH em shopify_shops restrito a linhas Nuvemshop (shop_domain nuvemshop/*),
 * mantendo nuvemshop_stores sincronizada com os campos de billing compatíveis.
 */
export async function patchNuvemshopShopRecord({
	supabaseRequest,
	storeId,
	patch,
	select = "*",
}) {
	const shopKey = getCanonicalShopKey(storeId);
	if (!storeId || !shopKey)
		return { ok: false, row: null, error: "missing_store_id" };

	const now = new Date().toISOString();
	const body = JSON.stringify({
		...patch,
		platform: "nuvemshop",
		updated_at: now,
	});

	const queryVariants = [
		`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}&platform=eq.nuvemshop&select=${select}`,
		`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}&select=${select}`,
	];

	let lastError = null;
	let matchedRow = null;
	for (const query of queryVariants) {
		try {
			const response = await supabaseRequest(query, {
				method: "PATCH",
				headers: { Prefer: "return=representation" },
				body,
			});
			if (response.ok) {
				const rows = await response.json().catch(() => []);
				if (Array.isArray(rows) && rows[0]) {
					matchedRow = rows[0];
					break;
				}
			} else {
				const text = await response.text().catch(() => "");
				lastError = text.slice(0, 300);
			}
		} catch (error) {
			lastError = String(error?.message || "patch_failed");
		}
	}

	await syncNuvemshopStoreBillingRow({ supabaseRequest, storeId, patch });

	if (matchedRow) {
		return { ok: true, row: matchedRow, error: null };
	}

	return { ok: false, row: null, error: lastError };
}
