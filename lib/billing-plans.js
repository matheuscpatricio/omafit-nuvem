/**
 * Planos Omafit na Nuvemshop, alinhados a `app/billing-plans.server.js` do app Shopify.
 * Vendáveis: Growth / Pro / Scale / Enterprise.
 * On-demand fica só para lojas que já estão nele; não entra na vitrine de planos.
 */

export const ENTERPRISE_IMAGES_INCLUDED = 2_000_000;

export const SELLABLE_PLAN_IDS = ["growth", "pro", "scale", "enterprise"];

const PLAN_ROWS = [
	{
		id: "ondemand",
		name: "On demand",
		sellable: false,
		description:
			"Plano legado. 50 sessões de try-on incluídas na criação da conta. Depois, cobrança por uso.",
		monthlyPriceUsd: 0,
		annualPriceUsd: null,
		imagesIncluded: 50,
		unlimitedTryOn: false,
		usdPricePerExtraImage: 0.18,
		trialDays: 0,
		featureKeys: [
			"billing.planOnDemandFeature1",
			"billing.planOnDemandFeature2",
		],
	},
	{
		id: "growth",
		name: "Growth",
		sellable: true,
		description: "1.000 sessões de try-on/mês · teste de 14 dias",
		monthlyPriceUsd: 99,
		annualPriceUsd: 999,
		imagesIncluded: 1000,
		unlimitedTryOn: false,
		usdPricePerExtraImage: 0.12,
		trialDays: 14,
		featureKeys: [
			"billing.planGrowthFeature1",
			"billing.planGrowthFeature2",
			"billing.planGrowthFeature3",
			"billing.planGrowthFeature4",
			"billing.planGrowthFeature5",
		],
	},
	{
		id: "pro",
		name: "Pro",
		sellable: true,
		description: "5.000 sessões de try-on/mês · teste de 14 dias",
		monthlyPriceUsd: 399,
		annualPriceUsd: 3990,
		imagesIncluded: 5000,
		unlimitedTryOn: false,
		usdPricePerExtraImage: 0.08,
		trialDays: 14,
		featureKeys: [
			"billing.planProFeature1",
			"billing.planProFeature2",
			"billing.planProFeature3",
			"billing.planProFeature4",
			"billing.planProFeature5",
		],
	},
	{
		id: "scale",
		name: "Scale",
		sellable: true,
		description: "15.000 sessões de try-on/mês · teste de 14 dias",
		monthlyPriceUsd: 999,
		annualPriceUsd: 9990,
		imagesIncluded: 15000,
		unlimitedTryOn: false,
		usdPricePerExtraImage: 0.04,
		trialDays: 14,
		featureKeys: [
			"billing.planScaleFeature1",
			"billing.planScaleFeature2",
			"billing.planScaleFeature3",
			"billing.planScaleFeature4",
			"billing.planScaleFeature5",
		],
	},
	{
		id: "enterprise",
		name: "Enterprise",
		sellable: true,
		description: "Sessões de try-on ilimitadas para marcas de alto volume",
		monthlyPriceUsd: 2499,
		annualPriceUsd: 24900,
		imagesIncluded: ENTERPRISE_IMAGES_INCLUDED,
		unlimitedTryOn: true,
		usdPricePerExtraImage: 0,
		trialDays: 0,
		featureKeys: [
			"billing.planEnterpriseFeature1",
			"billing.planEnterpriseFeature2",
			"billing.planEnterpriseFeature3",
			"billing.planEnterpriseFeature4",
			"billing.planEnterpriseFeature5",
		],
	},
];

export function normalizePlanId(planId) {
	const normalized = String(planId || "ondemand").trim().toLowerCase();
	if (
		normalized.includes("ondemand") ||
		normalized.includes("on-demand") ||
		["basic", "starter", "free"].includes(normalized)
	) {
		return "ondemand";
	}
	if (normalized.includes("enterprise")) return "enterprise";
	if (normalized === "scale") return "scale";
	if (normalized.includes("professional") || normalized === "pro") return "pro";
	if (normalized.includes("growth")) return "growth";
	return "ondemand";
}

function toClientPlan(row, rate) {
	const fx = Number(rate || 1);
	const monthlyPrice = Number((row.monthlyPriceUsd * fx).toFixed(2));
	const annualDiscountUsd =
		row.annualPriceUsd == null
			? undefined
			: row.monthlyPriceUsd * 12 - row.annualPriceUsd;
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		sellable: row.sellable,
		monthlyPrice,
		monthlyPriceUsd: row.monthlyPriceUsd,
		annualPriceUsd: row.annualPriceUsd || undefined,
		annualDiscountUsd: annualDiscountUsd || undefined,
		imagesIncluded: row.imagesIncluded,
		unlimitedTryOn: row.unlimitedTryOn,
		pricePerExtraImage: Number((row.usdPricePerExtraImage * fx).toFixed(2)),
		currency: "BRL",
		usdPricePerExtraImage: row.usdPricePerExtraImage,
		trialDays: row.trialDays,
		featureKeys: row.featureKeys,
	};
}

export function getPlanDefinition(planId, rate = 5.7) {
	const normalized = normalizePlanId(planId);
	const row = PLAN_ROWS.find((plan) => plan.id === normalized) || PLAN_ROWS[0];
	return toClientPlan(row, rate);
}

export function getSellablePlanCatalog(rate = 5.7) {
	return PLAN_ROWS.filter((plan) => plan.sellable).map((plan) => toClientPlan(plan, rate));
}

/** Catálogo da UI. Loja ainda no On-demand continua vendo o card legado. */
export function getPlanCatalogForStore(currentPlanId, rate = 5.7) {
	const sellable = getSellablePlanCatalog(rate);
	const current = normalizePlanId(currentPlanId);
	if (sellable.some((plan) => plan.id === current)) return sellable;
	return [getPlanDefinition(current, rate), ...sellable];
}

export function isPaidSellablePlan(planId) {
	const plan = getPlanDefinition(planId, 1);
	return plan.sellable && plan.monthlyPriceUsd > 0;
}
