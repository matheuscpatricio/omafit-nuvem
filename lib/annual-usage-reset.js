/**
 * Reset mensal da cota de try-on para assinaturas Stripe ANUAIS.
 *
 * Assinaturas mensais tem o uso zerado pelo webhook invoice.paid a cada renovacao.
 * Assinaturas anuais so recebem invoice.paid uma vez por ano, entao a cota mensal
 * (images_used_month) precisa virar a cada mes de ciclo (aniversario do periodo anual).
 *
 * Onde fica o marcador do ciclo:
 * - billing_cycle_start / billing_cycle_end / last_billed_images existem apenas em
 *   shopify_shops (linha nuvemshop/{storeId}). nuvemshop_stores nao tem essas colunas,
 *   e loadLegacyShopRecord le nuvemshop_stores primeiro, entao o marcador e lido
 *   diretamente de shopify_shops aqui.
 * - billing_cycle_start guarda o inicio da janela mensal de uso atual. Ao virar o mes,
 *   ele avanca para o inicio da janela corrente. billing_cycle_end continua sendo o fim
 *   do periodo Stripe (anual).
 * - Se a linha nuvemshop/{storeId} ainda nao existe em shopify_shops, ela e criada com o
 *   marcador (senao o reset se repetiria a cada leitura e zeraria o uso sempre).
 *
 * Sem migracao de banco.
 */
import { getCanonicalShopKey } from "./nuvemshop-shop-keys.js";
import {
	extractBillingIntervalFromSubscription,
	getStripeClient,
} from "./stripe-billing.js";

const intervalCache = new Map();
const INTERVAL_CACHE_TTL_MS = 10 * 60 * 1000;

export function addUtcMonths(date, months) {
	const source = new Date(date);
	const day = source.getUTCDate();
	const result = new Date(source.getTime());
	result.setUTCDate(1);
	result.setUTCMonth(result.getUTCMonth() + months);
	const lastDay = new Date(
		Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
	).getUTCDate();
	result.setUTCDate(Math.min(day, lastDay));
	return result;
}

/** Inicio da janela mensal (aniversario de anchor) que contem now. */
export function currentMonthlyWindowStart(anchor, now = new Date()) {
	const start = new Date(anchor);
	const current = new Date(now);
	if (Number.isNaN(start.getTime()) || Number.isNaN(current.getTime()))
		return null;
	if (current < start) return start;
	let months = 0;
	while (months < 240 && addUtcMonths(start, months + 1) <= current) months++;
	return addUtcMonths(start, months);
}

function subscriptionPeriod(subscription) {
	const item = subscription?.items?.data?.[0] || {};
	const start = subscription?.current_period_start ?? item.current_period_start;
	const end = subscription?.current_period_end ?? item.current_period_end;
	return {
		start: start ? new Date(Number(start) * 1000) : null,
		end: end ? new Date(Number(end) * 1000) : null,
	};
}

async function loadSubscriptionInfo(subscriptionId, stripeClientOverride) {
	const cached = intervalCache.get(subscriptionId);
	if (cached && cached.expiresAt > Date.now()) return cached.value;
	const stripe = stripeClientOverride || getStripeClient();
	if (!stripe) return null;
	try {
		const subscription = await stripe.subscriptions.retrieve(subscriptionId);
		const period = subscriptionPeriod(subscription);
		const value = {
			interval: extractBillingIntervalFromSubscription(subscription),
			periodStart: period.start,
			periodEnd: period.end,
		};
		intervalCache.set(subscriptionId, {
			value,
			expiresAt: Date.now() + INTERVAL_CACHE_TTL_MS,
		});
		return value;
	} catch (_error) {
		return null;
	}
}

export function clearAnnualUsageIntervalCache() {
	intervalCache.clear();
}

async function readRows(response) {
	if (!response?.ok) return null;
	const rows = await response.json().catch(() => null);
	return Array.isArray(rows) ? rows : null;
}

async function loadCompatCycleRow(supabaseRequest, shopKey) {
	const response = await supabaseRequest(
		`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}&select=shop_domain,billing_cycle_start,billing_cycle_end,images_used_month,last_billed_images&limit=1`,
		{ method: "GET" },
	).catch(() => null);
	const rows = await readRows(response);
	return { ok: rows !== null, row: rows?.[0] || null };
}

async function saveCompatMarker({
	supabaseRequest,
	shopKey,
	compatRowExists,
	patch,
	shopRecord,
}) {
	if (compatRowExists) {
		const response = await supabaseRequest(
			`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}&select=shop_domain`,
			{
				method: "PATCH",
				headers: { Prefer: "return=representation" },
				body: JSON.stringify({
					...patch,
					updated_at: new Date().toISOString(),
				}),
			},
		).catch(() => null);
		const rows = await readRows(response);
		return Boolean(rows?.[0]);
	}
	const response = await supabaseRequest(
		"shopify_shops?on_conflict=shop_domain&select=shop_domain",
		{
			method: "POST",
			headers: { Prefer: "resolution=merge-duplicates,return=representation" },
			body: JSON.stringify([
				{
					shop_domain: shopKey,
					platform: "nuvemshop",
					plan: String(shopRecord?.plan || "growth"),
					...patch,
					updated_at: new Date().toISOString(),
				},
			]),
		},
	).catch(() => null);
	const rows = await readRows(response);
	return Boolean(rows?.[0]);
}

async function resetNuvemshopStoresUsage(supabaseRequest, storeId) {
	if (!/^\d+$/.test(String(storeId))) return;
	await supabaseRequest(
		`nuvemshop_stores?store_id=eq.${encodeURIComponent(String(storeId))}&select=store_id`,
		{
			method: "PATCH",
			body: JSON.stringify({
				images_used_month: 0,
				updated_at: new Date().toISOString(),
			}),
		},
	).catch(() => null);
}

/**
 * Retorna o registro com a cota mensal zerada quando a assinatura e anual e
 * virou o mes do ciclo. Para assinaturas mensais nao altera nada.
 */
export async function refreshAnnualSubscriptionMonthlyUsage({
	storeId,
	shopRecord,
	supabaseRequest,
	now = new Date(),
	stripeClientOverride = null,
}) {
	if (!shopRecord || !supabaseRequest || !storeId) return shopRecord;
	const subscriptionId = String(shopRecord.stripe_subscription_id || "").trim();
	if (!subscriptionId) return shopRecord;
	if (String(shopRecord.billing_mode || "stripe") !== "stripe")
		return shopRecord;

	const info = await loadSubscriptionInfo(subscriptionId, stripeClientOverride);
	if (!info || info.interval !== "annual") return shopRecord;

	const shopKey = getCanonicalShopKey(storeId);
	const compat = await loadCompatCycleRow(supabaseRequest, shopKey);
	if (!compat.ok) return shopRecord; // leitura falhou: nao arrisca reset indevido
	const compatRow = compat.row;

	const storedStart = compatRow?.billing_cycle_start
		? new Date(compatRow.billing_cycle_start)
		: null;
	const anchor =
		storedStart && !Number.isNaN(storedStart.getTime())
			? storedStart
			: info.periodStart;
	if (!anchor) return shopRecord;

	const storedEnd = compatRow?.billing_cycle_end
		? new Date(compatRow.billing_cycle_end)
		: null;
	const periodEnd =
		storedEnd && !Number.isNaN(storedEnd.getTime())
			? storedEnd
			: info.periodEnd;

	const windowStart = currentMonthlyWindowStart(anchor, now);
	if (!windowStart) return shopRecord;

	const withCycle = {
		...shopRecord,
		billing_cycle_start: anchor.toISOString(),
		...(periodEnd ? { billing_cycle_end: periodEnd.toISOString() } : {}),
	};

	// Mesmo mes de ciclo: nao zera. Garante o marcador se ainda nao existe.
	if (windowStart.getTime() <= anchor.getTime()) {
		if (!compatRow?.billing_cycle_start) {
			await saveCompatMarker({
				supabaseRequest,
				shopKey,
				compatRowExists: Boolean(compatRow),
				patch: {
					billing_cycle_start: anchor.toISOString(),
					...(periodEnd ? { billing_cycle_end: periodEnd.toISOString() } : {}),
					...(!compatRow
						? {
								images_used_month:
									Number(shopRecord.images_used_month || 0) || 0,
							}
						: {}),
				},
				shopRecord,
			});
		}
		return withCycle;
	}

	// Depois do fim do periodo anual a renovacao (invoice.paid) reinicia o ciclo.
	if (periodEnd && windowStart.getTime() >= periodEnd.getTime()) {
		return withCycle;
	}

	const saved = await saveCompatMarker({
		supabaseRequest,
		shopKey,
		compatRowExists: Boolean(compatRow),
		patch: {
			billing_cycle_start: windowStart.toISOString(),
			...(periodEnd ? { billing_cycle_end: periodEnd.toISOString() } : {}),
			images_used_month: 0,
			last_billed_images: 0,
		},
		shopRecord,
	});
	// So zera nuvemshop_stores (fonte lida primeiro) se o marcador foi salvo;
	// caso contrario o reset se repetiria a cada leitura.
	if (!saved) return withCycle;

	await resetNuvemshopStoresUsage(supabaseRequest, storeId);

	return {
		...withCycle,
		images_used_month: 0,
		last_billed_images: 0,
		billing_cycle_start: windowStart.toISOString(),
	};
}
