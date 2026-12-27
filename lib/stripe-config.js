import { isPaidSellablePlan } from "./billing-plans.js";

const PLAN_PRICE_ENV_KEYS = {
	ondemand: {
		monthly: ["STRIPE_PRICE_ONDEMAND", "STRIPE_PRICE_ONDEMAND_BRL"],
		annual: [],
	},
	growth: {
		monthly: ["STRIPE_PRICE_GROWTH", "STRIPE_PRICE_GROWTH_BRL"],
		annual: ["STRIPE_PRICE_GROWTH_ANNUAL", "STRIPE_PRICE_GROWTH_ANNUAL_BRL"],
	},
	pro: {
		monthly: ["STRIPE_PRICE_PRO", "STRIPE_PRICE_PRO_BRL"],
		annual: ["STRIPE_PRICE_PRO_ANNUAL", "STRIPE_PRICE_PRO_ANNUAL_BRL"],
	},
	scale: {
		monthly: ["STRIPE_PRICE_SCALE", "STRIPE_PRICE_SCALE_BRL"],
		annual: ["STRIPE_PRICE_SCALE_ANNUAL", "STRIPE_PRICE_SCALE_ANNUAL_BRL"],
	},
	enterprise: {
		monthly: ["STRIPE_PRICE_ENTERPRISE", "STRIPE_PRICE_ENTERPRISE_BRL"],
		annual: [
			"STRIPE_PRICE_ENTERPRISE_ANNUAL",
			"STRIPE_PRICE_ENTERPRISE_ANNUAL_BRL",
		],
	},
};

export const BILLING_INTERVALS = ["monthly", "annual"];

function readEnvPrice(...keys) {
	for (const key of keys) {
		const value = String(process.env[key] || "").trim();
		if (value) return value;
	}
	return "";
}

/**
 * Normaliza o intervalo de cobrança.
 * Aceita "monthly" | "annual" (e aliases "month"/"year"/"yearly"/"anual").
 * Vazio/ausente => "monthly". Valor desconhecido => null.
 */
export function normalizeBillingInterval(interval) {
	const normalized = String(interval ?? "")
		.trim()
		.toLowerCase();
	if (!normalized) return "monthly";
	if (["monthly", "month", "mensal"].includes(normalized)) return "monthly";
	if (["annual", "annually", "yearly", "year", "anual"].includes(normalized))
		return "annual";
	return null;
}

export function getStripeSecretKey() {
	return String(process.env.STRIPE_SECRET_KEY || "").trim();
}

export function getStripeWebhookSecret() {
	return String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();
}

export function isStripeConfigured() {
	return Boolean(getStripeSecretKey());
}

function orderKeysForCurrency(keys, currency) {
	const preferred = String(currency || "")
		.trim()
		.toLowerCase();
	if (preferred !== "brl") return keys;
	return [
		...keys.filter((key) => key.endsWith("_BRL")),
		...keys.filter((key) => !key.endsWith("_BRL")),
	];
}

/**
 * Price ID do plano para o intervalo informado.
 * Assinatura retrocompatível: getStripePriceIdForPlan(planId) => mensal.
 * @param {string} planId
 * @param {"monthly"|"annual"|{interval?: string, currency?: string}} [interval]
 * @param {{currency?: string}} [options] currency "brl" prefere a variante _BRL.
 */
export function getStripePriceIdForPlan(
	planId,
	interval = "monthly",
	options = {},
) {
	const normalized = String(planId || "ondemand")
		.trim()
		.toLowerCase();
	const entry = PLAN_PRICE_ENV_KEYS[normalized];
	if (!entry) return "";

	let intervalInput = interval;
	let currency = options?.currency;
	if (interval && typeof interval === "object") {
		intervalInput = interval.interval;
		currency = interval.currency ?? currency;
	}
	const normalizedInterval = normalizeBillingInterval(intervalInput);
	if (!normalizedInterval) return "";
	const keys = entry[normalizedInterval] || [];
	if (!keys.length) return "";
	return readEnvPrice(...orderKeysForCurrency(keys, currency));
}

/** Nome da variável de ambiente esperada para plano + intervalo (para mensagens de erro). */
export function getStripePriceEnvKeyForPlan(planId, interval = "monthly") {
	const normalized = String(planId || "")
		.trim()
		.toLowerCase();
	const normalizedInterval = normalizeBillingInterval(interval) || "monthly";
	const keys = PLAN_PRICE_ENV_KEYS[normalized]?.[normalizedInterval] || [];
	return keys[0] || "";
}

function findPriceMatch(priceId) {
	const target = String(priceId || "").trim();
	if (!target) return null;
	for (const [planId, entry] of Object.entries(PLAN_PRICE_ENV_KEYS)) {
		for (const interval of BILLING_INTERVALS) {
			for (const key of entry[interval] || []) {
				const value = String(process.env[key] || "").trim();
				if (value && value === target) {
					return { planId, interval };
				}
			}
		}
	}
	return null;
}

export function getPlanIdForStripePriceId(priceId) {
	return findPriceMatch(priceId)?.planId || "";
}

/** "monthly" | "annual" | null conforme o Price ID configurado (USD ou BRL). */
export function getBillingIntervalForStripePriceId(priceId) {
	return findPriceMatch(priceId)?.interval || null;
}

/** Disponibilidade de Price IDs anuais por plano vendável. */
export function getAnnualPriceAvailability() {
	const availability = {};
	for (const planId of ["growth", "pro", "scale", "enterprise"]) {
		availability[planId] = Boolean(getStripePriceIdForPlan(planId, "annual"));
	}
	return availability;
}

export function planRequiresStripeCheckout(planId) {
	return isPaidSellablePlan(planId);
}

export function toStripeAmountInCents(amount) {
	return Math.max(0, Math.round(Number(amount || 0) * 100));
}
