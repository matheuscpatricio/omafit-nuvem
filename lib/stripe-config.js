import { isPaidSellablePlan } from "./billing-plans.js";

const PLAN_PRICE_ENV_KEYS = {
	ondemand: ["STRIPE_PRICE_ONDEMAND", "STRIPE_PRICE_ONDEMAND_BRL"],
	growth: ["STRIPE_PRICE_GROWTH", "STRIPE_PRICE_GROWTH_BRL"],
	pro: ["STRIPE_PRICE_PRO", "STRIPE_PRICE_PRO_BRL"],
	scale: ["STRIPE_PRICE_SCALE", "STRIPE_PRICE_SCALE_BRL"],
	enterprise: ["STRIPE_PRICE_ENTERPRISE", "STRIPE_PRICE_ENTERPRISE_BRL"],
};

function readEnvPrice(...keys) {
	for (const key of keys) {
		const value = String(process.env[key] || "").trim();
		if (value) return value;
	}
	return "";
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

export function getStripePriceIdForPlan(planId) {
	const normalized = String(planId || "ondemand")
		.trim()
		.toLowerCase();
	const keys = PLAN_PRICE_ENV_KEYS[normalized];
	if (!keys) return "";
	return readEnvPrice(...keys);
}

export function getPlanIdForStripePriceId(priceId) {
	const target = String(priceId || "").trim();
	if (!target) return "";
	for (const [planId, keys] of Object.entries(PLAN_PRICE_ENV_KEYS)) {
		for (const key of keys) {
			const value = String(process.env[key] || "").trim();
			if (value && value === target) {
				return planId;
			}
		}
	}
	return "";
}

export function planRequiresStripeCheckout(planId) {
	return isPaidSellablePlan(planId);
}

export function toStripeAmountInCents(amount) {
	return Math.max(0, Math.round(Number(amount || 0) * 100));
}
