import Stripe from "stripe";
import { getPlanDefinition } from "./billing-plans.js";
import {
	getCanonicalShopKey,
	patchNuvemshopShopRecord,
	storeIdFromNuvemshopShopKey,
} from "./nuvemshop-shop-keys.js";
import {
	getAnnualPriceAvailability,
	getBillingIntervalForStripePriceId,
	getPlanIdForStripePriceId,
	getStripePriceEnvKeyForPlan,
	getStripePriceIdForPlan,
	getStripeSecretKey,
	getStripeWebhookSecret,
	isStripeConfigured,
	normalizeBillingInterval,
	planRequiresStripeCheckout,
	toStripeAmountInCents,
} from "./stripe-config.js";

let stripeClient = null;

export function getStripeClient() {
	if (!isStripeConfigured()) return null;
	if (!stripeClient) {
		stripeClient = new Stripe(getStripeSecretKey());
	}
	return stripeClient;
}

/**
 * Mapeia o status de assinatura Stripe para valores válidos do enum
 * `billing_status_type` do Supabase: pending | active | inactive | cancelled | manual.
 * Nunca retorna "past_due" (que fica em `stripe_payment_status`).
 */
export function mapStripeStatusToBillingStatus(subscriptionStatus) {
	const normalized = String(subscriptionStatus || "")
		.trim()
		.toLowerCase();
	if (normalized === "active" || normalized === "trialing") return "active";
	if (normalized === "canceled" || normalized === "cancelled")
		return "cancelled";
	if (normalized === "incomplete") return "pending";
	return "inactive";
}

export function extractPlanIdFromSubscription(
	subscription,
	fallbackPlanId = "growth",
) {
	const items = Array.isArray(subscription?.items?.data)
		? subscription.items.data
		: [];
	for (const item of items) {
		const priceId = String(item?.price?.id || item?.plan?.id || "").trim();
		const mapped = getPlanIdForStripePriceId(priceId);
		if (mapped) return mapped;
	}
	const metaPlan = String(subscription?.metadata?.plan_id || "")
		.trim()
		.toLowerCase();
	if (metaPlan) return metaPlan;
	return (
		String(fallbackPlanId || "growth")
			.trim()
			.toLowerCase() || "growth"
	);
}

/** Intervalo ("monthly" | "annual") do Price ativo da assinatura, ou null. */
export function extractBillingIntervalFromSubscription(subscription) {
	const items = Array.isArray(subscription?.items?.data)
		? subscription.items.data
		: [];
	for (const item of items) {
		const priceId = String(item?.price?.id || item?.plan?.id || "").trim();
		const mapped = getBillingIntervalForStripePriceId(priceId);
		if (mapped) return mapped;
	}
	for (const item of items) {
		const recurring = String(
			item?.price?.recurring?.interval || item?.plan?.interval || "",
		)
			.trim()
			.toLowerCase();
		if (recurring === "year") return "annual";
		if (recurring === "month") return "monthly";
	}
	const meta = normalizeBillingInterval(
		subscription?.metadata?.billing_interval,
	);
	if (subscription?.metadata?.billing_interval && meta) return meta;
	return null;
}

export class StripePriceNotConfiguredError extends Error {
	constructor(planId, interval) {
		const envKey = getStripePriceEnvKeyForPlan(planId, interval);
		const label = interval === "annual" ? "anual" : "mensal";
		super(
			`Price ID Stripe ${label} ausente para o plano ${planId}. Configure ${envKey || "STRIPE_PRICE_*"}${envKey ? ` (ou ${envKey}_BRL)` : ""} no ambiente.`,
		);
		this.name = "StripePriceNotConfiguredError";
		this.code =
			interval === "annual"
				? "annual_price_not_configured"
				: "price_not_configured";
		this.statusCode = interval === "annual" ? 400 : 500;
		this.planId = planId;
		this.interval = interval;
	}
}

export class InvalidBillingIntervalError extends Error {
	constructor(interval) {
		super(
			`Intervalo de cobranca invalido: ${String(interval)}. Use "monthly" ou "annual".`,
		);
		this.name = "InvalidBillingIntervalError";
		this.code = "invalid_billing_interval";
		this.statusCode = 400;
	}
}

function resolveRequestedInterval(interval) {
	const normalized = normalizeBillingInterval(interval);
	if (!normalized) throw new InvalidBillingIntervalError(interval);
	return normalized;
}

function resolvePriceIdOrThrow(planId, interval, currency = "") {
	const priceId = getStripePriceIdForPlan(planId, interval, { currency });
	if (!priceId) throw new StripePriceNotConfiguredError(planId, interval);
	return priceId;
}

export function extractStoreIdFromStripeObject(obj) {
	const candidates = [
		obj?.metadata?.store_id,
		obj?.subscription_details?.metadata?.store_id,
		obj?.parent?.subscription_details?.metadata?.store_id,
		obj?.lines?.data?.[0]?.metadata?.store_id,
		obj?.client_reference_id,
	];
	for (const candidate of candidates) {
		const trimmed = String(candidate || "").trim();
		if (trimmed) return trimmed;
	}
	return "";
}

async function resolveStoreIdFromSupabase({
	supabaseRequest,
	customerId = "",
	subscriptionId = "",
}) {
	if (!supabaseRequest) return "";
	const subId = String(subscriptionId || "").trim();
	const custId = String(customerId || "").trim();

	const shopifyQueries = [];
	if (subId) {
		shopifyQueries.push(
			`shopify_shops?stripe_subscription_id=eq.${encodeURIComponent(subId)}&platform=eq.nuvemshop&select=shop_domain&limit=1`,
		);
	}
	if (custId) {
		shopifyQueries.push(
			`shopify_shops?stripe_customer_id=eq.${encodeURIComponent(custId)}&platform=eq.nuvemshop&select=shop_domain&limit=1`,
		);
	}
	for (const query of shopifyQueries) {
		try {
			const response = await supabaseRequest(query, { method: "GET" });
			if (response.ok) {
				const rows = await response.json().catch(() => []);
				const domain = String(rows?.[0]?.shop_domain || "");
				const storeId = storeIdFromNuvemshopShopKey(domain);
				if (storeId) return storeId;
			}
		} catch (_error) {
			// continue fallback
		}
	}

	const nuvemQueries = [];
	if (subId) {
		nuvemQueries.push(
			`nuvemshop_stores?stripe_subscription_id=eq.${encodeURIComponent(subId)}&select=store_id&limit=1`,
		);
	}
	if (custId) {
		nuvemQueries.push(
			`nuvemshop_stores?stripe_customer_id=eq.${encodeURIComponent(custId)}&select=store_id&limit=1`,
		);
	}
	for (const query of nuvemQueries) {
		try {
			const response = await supabaseRequest(query, { method: "GET" });
			if (response.ok) {
				const rows = await response.json().catch(() => []);
				const storeId = String(rows?.[0]?.store_id || "").trim();
				if (storeId) return storeId;
			}
		} catch (_error) {
			// continue fallback
		}
	}

	return "";
}

async function resolveStripeStoreId(obj, supabaseRequest) {
	const direct = extractStoreIdFromStripeObject(obj);
	if (direct) return direct;
	const customerId =
		typeof obj?.customer === "string" ? obj.customer : obj?.customer?.id || "";
	const subscriptionId =
		(typeof obj?.subscription === "string"
			? obj.subscription
			: obj?.subscription?.id) ||
		obj?.parent?.subscription_details?.subscription ||
		(obj?.object === "subscription" ? obj?.id : "") ||
		"";
	return resolveStoreIdFromSupabase({
		supabaseRequest,
		customerId,
		subscriptionId,
	});
}

export function verifyStripeWebhookSignature(rawBody, signatureHeader) {
	const secret = getStripeWebhookSecret();
	if (!secret) return null;
	const stripe = getStripeClient();
	if (!stripe) return null;
	try {
		return stripe.webhooks.constructEvent(
			rawBody,
			String(signatureHeader || ""),
			secret,
		);
	} catch (_error) {
		return null;
	}
}

export async function getOrCreateStripeCustomer({
	stripe,
	storeId,
	shopRecord = null,
	email = "",
	storeName = "",
	supabaseRequest,
}) {
	const existingId = String(shopRecord?.stripe_customer_id || "").trim();
	if (existingId) {
		try {
			const customer = await stripe.customers.retrieve(existingId);
			if (!customer.deleted) return customer;
		} catch (_error) {
			// create a new customer below
		}
	}

	const customer = await stripe.customers.create({
		email: email || undefined,
		name: storeName || undefined,
		metadata: {
			store_id: String(storeId),
			shop_key: getCanonicalShopKey(storeId),
			platform: "nuvemshop",
		},
	});

	if (supabaseRequest) {
		await patchNuvemshopShopRecord({
			supabaseRequest,
			storeId,
			patch: {
				stripe_customer_id: customer.id,
				billing_mode: "stripe",
			},
		});
	}

	return customer;
}

export async function createStripeCheckoutSession({
	storeId,
	planId,
	storeUrl = "",
	shopRecord = null,
	email = "",
	storeName = "",
	successUrl,
	cancelUrl,
	supabaseRequest,
	allowTrial = true,
	stripeClientOverride = null,
	interval = "monthly",
	billingInterval,
}) {
	const stripe = stripeClientOverride || getStripeClient();
	if (!stripe) {
		throw new Error("Stripe nao configurado. Defina STRIPE_SECRET_KEY.");
	}

	const normalizedPlanId = String(planId || "")
		.trim()
		.toLowerCase();
	if (!planRequiresStripeCheckout(normalizedPlanId)) {
		throw new Error("Este plano nao requer checkout Stripe.");
	}

	const normalizedInterval = resolveRequestedInterval(
		billingInterval ?? interval,
	);
	// Anual sem Price ID anual configurado falha explicitamente (nunca cai no mensal).
	const priceId = resolvePriceIdOrThrow(normalizedPlanId, normalizedInterval);

	const customer = await getOrCreateStripeCustomer({
		stripe,
		storeId,
		shopRecord,
		email,
		storeName,
		supabaseRequest,
	});

	const trialDays = allowTrial
		? Number(getPlanDefinition(normalizedPlanId, 1).trialDays || 0)
		: 0;
	const session = await stripe.checkout.sessions.create({
		mode: "subscription",
		customer: customer.id,
		line_items: [{ price: priceId, quantity: 1 }],
		success_url: successUrl,
		cancel_url: cancelUrl,
		client_reference_id: String(storeId),
		metadata: {
			store_id: String(storeId),
			plan_id: normalizedPlanId,
			billing_interval: normalizedInterval,
			shop_key: getCanonicalShopKey(storeId),
			platform: "nuvemshop",
		},
		subscription_data: {
			...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
			metadata: {
				store_id: String(storeId),
				plan_id: normalizedPlanId,
				billing_interval: normalizedInterval,
				shop_key: getCanonicalShopKey(storeId),
				platform: "nuvemshop",
			},
		},
		allow_promotion_codes: true,
		billing_address_collection: "auto",
	});

	return { session, customerId: customer.id, interval: normalizedInterval };
}

/**
 * Atualiza o plano de uma assinatura Stripe já ativa (upgrade/downgrade)
 * sem criar uma nova Checkout Session nem conceder um segundo trial.
 */
export async function updateStripeSubscriptionPlan({
	storeId,
	planId,
	subscriptionId,
	supabaseRequest,
	upsertStoreRecord,
	session,
	storeInfo = {},
	getPlanDefinition: getPlanDef = getPlanDefinition,
	convertUsdToBrl,
	usdRate,
	stripeClientOverride = null,
	interval = "monthly",
	billingInterval,
}) {
	const stripe = stripeClientOverride || getStripeClient();
	const subId = String(subscriptionId || "").trim();
	if (!stripe || !subId) {
		return { updated: false, reason: "no_subscription" };
	}

	const normalizedPlanId = String(planId || "")
		.trim()
		.toLowerCase();
	if (!planRequiresStripeCheckout(normalizedPlanId)) {
		return { updated: false, reason: "plan_not_stripe" };
	}

	const requestedInterval = billingInterval ?? interval;
	const normalizedInterval = resolveRequestedInterval(requestedInterval);

	let existing;
	try {
		existing = await stripe.subscriptions.retrieve(subId);
	} catch (_error) {
		return { updated: false, reason: "subscription_not_found" };
	}

	const status = String(existing?.status || "").toLowerCase();
	if (!["active", "trialing", "past_due"].includes(status)) {
		return { updated: false, reason: `subscription_${status || "inactive"}` };
	}

	const currentItem = existing?.items?.data?.[0];
	if (!currentItem?.id) {
		return { updated: false, reason: "missing_subscription_item" };
	}

	// Mantem a moeda da assinatura atual (evita misturar USD/BRL no mesmo cliente).
	const currentCurrency = String(
		currentItem?.price?.currency || existing?.currency || "",
	)
		.trim()
		.toLowerCase();
	const priceId = resolvePriceIdOrThrow(
		normalizedPlanId,
		normalizedInterval,
		currentCurrency,
	);

	const updatedSubscription = await stripe.subscriptions.update(subId, {
		items: [{ id: currentItem.id, price: priceId }],
		proration_behavior: "create_prorations",
		metadata: {
			...(existing.metadata || {}),
			store_id: String(storeId),
			plan_id: normalizedPlanId,
			billing_interval: normalizedInterval,
			shop_key: getCanonicalShopKey(storeId),
			platform: "nuvemshop",
		},
	});

	const record = await applyStripeSubscriptionToStore({
		storeId,
		planId: normalizedPlanId,
		subscription: updatedSubscription,
		customerId:
			typeof updatedSubscription.customer === "string"
				? updatedSubscription.customer
				: updatedSubscription.customer?.id || null,
		supabaseRequest,
		upsertStoreRecord,
		session,
		storeInfo,
		getPlanDefinition: getPlanDef,
		convertUsdToBrl,
		usdRate,
	});

	return {
		updated: true,
		subscription: updatedSubscription,
		record,
		interval: normalizedInterval,
	};
}

export async function createStripePortalSession({
	storeId,
	shopRecord,
	returnUrl,
	stripeClientOverride = null,
}) {
	const stripe = stripeClientOverride || getStripeClient();
	if (!stripe) {
		throw new Error("Stripe nao configurado. Defina STRIPE_SECRET_KEY.");
	}

	const customerId = String(shopRecord?.stripe_customer_id || "").trim();
	if (!customerId) {
		throw new Error("Nenhum cliente Stripe vinculado a esta loja.");
	}

	const session = await stripe.billingPortal.sessions.create({
		customer: customerId,
		return_url: returnUrl,
	});

	return session;
}

export async function applyStripeSubscriptionToStore({
	storeId,
	planId,
	subscription,
	customerId,
	supabaseRequest,
	upsertStoreRecord,
	session,
	storeInfo = {},
	getPlanDefinition: getPlanDef = getPlanDefinition,
	convertUsdToBrl,
	usdRate,
}) {
	const planDef = getPlanDef(planId);
	const pricePerExtraImageBrl = convertUsdToBrl(
		planDef.usdPricePerExtraImage || 0,
		usdRate,
	);
	const subscriptionStatus = String(subscription?.status || "").toLowerCase();
	const billingStatus = mapStripeStatusToBillingStatus(subscriptionStatus);

	const patch = {
		plan: planDef.id,
		billing_status: billingStatus,
		images_included: planDef.imagesIncluded,
		price_per_extra_image: pricePerExtraImageBrl,
		currency: "BRL",
		billing_mode: "stripe",
		stripe_customer_id: customerId || subscription?.customer || null,
		stripe_subscription_id: subscription?.id || null,
		stripe_payment_status: subscriptionStatus || null,
		billing_cycle_start: subscription?.current_period_start
			? new Date(subscription.current_period_start * 1000).toISOString()
			: new Date().toISOString(),
		billing_cycle_end: subscription?.current_period_end
			? new Date(subscription.current_period_end * 1000).toISOString()
			: null,
	};

	const patched = await patchNuvemshopShopRecord({
		supabaseRequest,
		storeId,
		patch,
	});

	if (patched.ok) return patched.row;

	if (upsertStoreRecord) {
		return upsertStoreRecord(session || { storeId }, {
			...storeInfo,
			id: storeId,
			plan: patch.plan,
			billing_status: patch.billing_status,
			images_included: patch.images_included,
			price_per_extra_image: patch.price_per_extra_image,
			currency: patch.currency,
			billing_mode: "stripe",
			stripe_customer_id: patch.stripe_customer_id,
			stripe_subscription_id: patch.stripe_subscription_id,
			stripe_payment_status: patch.stripe_payment_status,
			billing_cycle_start: patch.billing_cycle_start,
			billing_cycle_end: patch.billing_cycle_end,
		});
	}

	return null;
}

async function resolveStripeCustomerCurrency(stripe, shopRecord) {
	const subscriptionId = String(
		shopRecord?.stripe_subscription_id || "",
	).trim();
	if (subscriptionId) {
		try {
			const sub = await stripe.subscriptions.retrieve(subscriptionId);
			const subCurrency = String(
				sub?.items?.data?.[0]?.price?.currency || sub?.currency || "",
			)
				.trim()
				.toLowerCase();
			if (subCurrency) return subCurrency;
		} catch (_error) {
			// fall through to customer lookup
		}
	}

	const customerId = String(shopRecord?.stripe_customer_id || "").trim();
	if (customerId) {
		try {
			const customer = await stripe.customers.retrieve(customerId);
			const custCurrency = String(customer?.currency || "")
				.trim()
				.toLowerCase();
			if (custCurrency) return custCurrency;
		} catch (_error) {
			// fallback below
		}
	}

	return "";
}

async function updateBillingUsageChargeRow({
	supabaseRequest,
	chargeId = null,
	predictionId = "",
	patch,
}) {
	if (!supabaseRequest || !patch) return;
	let filter = "";
	if (chargeId != null && String(chargeId).trim()) {
		filter = `id=eq.${encodeURIComponent(String(chargeId))}`;
	} else if (predictionId) {
		filter = `prediction_id=eq.${encodeURIComponent(String(predictionId))}&platform=eq.nuvemshop`;
	} else {
		return;
	}
	try {
		await supabaseRequest(`billing_usage_charges?${filter}`, {
			method: "PATCH",
			body: JSON.stringify(patch),
		});
	} catch (_error) {
		// best-effort audit update
	}
}

async function markStoreUsageChargesPaid({
	supabaseRequest,
	storeId,
	invoiceId,
}) {
	if (!supabaseRequest || !storeId || !invoiceId) return;
	try {
		await supabaseRequest(
			`billing_usage_charges?store_id=eq.${encodeURIComponent(String(storeId))}&platform=eq.nuvemshop&status=in.(pending,queued)`,
			{
				method: "PATCH",
				body: JSON.stringify({
					status: "paid",
					stripe_invoice_id: String(invoiceId),
				}),
			},
		);
	} catch (_error) {
		// best-effort audit update
	}
}

/**
 * Anexa item de excedente à próxima fatura da assinatura Stripe do cliente,
 * na mesma moeda da assinatura/cliente (sem emitir micro-faturas avulsas por try-on).
 */
export async function chargeStripeOverage({
	storeId,
	shopRecord,
	amountBrl = 0,
	amountUsd = 0,
	units,
	description,
	predictionId = "",
	chargeId = null,
	supabaseRequest,
	stripeClientOverride = null,
}) {
	const stripe = stripeClientOverride || getStripeClient();
	const customerId = String(shopRecord?.stripe_customer_id || "").trim();
	const subscriptionId = String(
		shopRecord?.stripe_subscription_id || "",
	).trim();

	if (!stripe || !customerId) {
		return { ok: false, reason: "stripe_not_ready" };
	}

	if (String(shopRecord?.billing_mode || "") !== "stripe") {
		return { ok: false, reason: "not_stripe_billing" };
	}

	const detectedCurrency = await resolveStripeCustomerCurrency(
		stripe,
		shopRecord,
	);
	let targetCurrency = detectedCurrency;
	if (!targetCurrency) {
		targetCurrency = Number(amountUsd || 0) > 0 ? "usd" : "brl";
	}

	const amount =
		targetCurrency === "usd" ? Number(amountUsd || 0) : Number(amountBrl || 0);

	if (amount <= 0) {
		return { ok: false, reason: "zero_amount" };
	}

	try {
		const invoiceItem = await stripe.invoiceItems.create({
			customer: customerId,
			...(subscriptionId ? { subscription: subscriptionId } : {}),
			amount: toStripeAmountInCents(amount),
			currency: targetCurrency,
			description: description || `Excedente try-on Omafit (${units} sessoes)`,
			metadata: {
				store_id: String(storeId),
				prediction_id: String(predictionId || ""),
				charge_id: chargeId != null ? String(chargeId) : "",
				units: String(units),
				platform: "nuvemshop",
				type: "overage",
			},
		});

		await updateBillingUsageChargeRow({
			supabaseRequest,
			chargeId,
			predictionId,
			patch: {
				status: "queued",
				amount,
				currency: targetCurrency.toUpperCase(),
				stripe_invoice_id: invoiceItem.id,
			},
		});

		return {
			ok: true,
			invoiceItemId: invoiceItem.id,
			status: "queued",
			amount,
			currency: targetCurrency.toUpperCase(),
			units,
		};
	} catch (error) {
		return {
			ok: false,
			reason: "stripe_error",
			error: String(error?.message || "stripe_overage_failed"),
		};
	}
}

export async function handleStripeWebhookEvent(event, deps) {
	const {
		supabaseRequest,
		upsertStoreRecord,
		resolveSession,
		getPlanDefinition: getPlanDef = getPlanDefinition,
		convertUsdToBrl,
		resolveUsdToBrlRate,
		loadLegacyShopRecord,
		stripeClientOverride = null,
	} = deps;

	const type = String(event?.type || "");
	const data = event?.data?.object || {};

	if (type === "checkout.session.completed") {
		const storeId = await resolveStripeStoreId(data, supabaseRequest);
		const planId = String(data.metadata?.plan_id || "growth").trim();
		if (!storeId) return { ok: false, reason: "missing_store_id" };

		const subscriptionId = String(data.subscription || "").trim();
		const customerId = String(data.customer || "").trim();
		const stripe = stripeClientOverride || getStripeClient();
		const subscription =
			subscriptionId && stripe
				? await stripe.subscriptions.retrieve(subscriptionId)
				: null;
		const resolvedPlanId = subscription
			? extractPlanIdFromSubscription(subscription, planId)
			: planId;
		const session = await resolveSession(storeId).catch(() => null);
		const shopRecord = await loadLegacyShopRecord(storeId).catch(() => null);
		const rate = await resolveUsdToBrlRate();

		const record = await applyStripeSubscriptionToStore({
			storeId,
			planId: resolvedPlanId,
			subscription,
			customerId,
			supabaseRequest,
			upsertStoreRecord,
			session,
			storeInfo: session?.store || shopRecord || {},
			getPlanDefinition: getPlanDef,
			convertUsdToBrl,
			usdRate: rate,
		});

		return { ok: true, action: "checkout_completed", storeId, record };
	}

	if (
		type === "customer.subscription.updated" ||
		type === "customer.subscription.deleted"
	) {
		const storeId = await resolveStripeStoreId(data, supabaseRequest);
		if (!storeId) return { ok: true, action: "subscription_ignored" };

		const session = await resolveSession(storeId).catch(() => null);
		const shopRecord = await loadLegacyShopRecord(storeId).catch(() => null);
		const planId = extractPlanIdFromSubscription(
			data,
			shopRecord?.plan || "growth",
		);
		const rate = await resolveUsdToBrlRate();

		if (type === "customer.subscription.deleted") {
			await patchNuvemshopShopRecord({
				supabaseRequest,
				storeId,
				patch: {
					billing_status: "cancelled",
					stripe_subscription_id: null,
					stripe_payment_status: "canceled",
				},
			});
			return { ok: true, action: "subscription_canceled", storeId };
		}

		const record = await applyStripeSubscriptionToStore({
			storeId,
			planId,
			subscription: data,
			customerId: data.customer,
			supabaseRequest,
			upsertStoreRecord,
			session,
			storeInfo: session?.store || shopRecord || {},
			getPlanDefinition: getPlanDef,
			convertUsdToBrl,
			usdRate: rate,
		});

		return {
			ok: true,
			action: "subscription_updated",
			storeId,
			planId,
			record,
		};
	}

	if (type === "invoice.payment_failed") {
		const storeId = await resolveStripeStoreId(data, supabaseRequest);
		if (!storeId) return { ok: true, action: "invoice_failed_ignored" };
		await patchNuvemshopShopRecord({
			supabaseRequest,
			storeId,
			patch: {
				billing_status: "inactive",
				stripe_payment_status: "past_due",
			},
		});
		return { ok: true, action: "invoice_payment_failed", storeId };
	}

	if (type === "invoice.paid") {
		const storeId = await resolveStripeStoreId(data, supabaseRequest);
		if (!storeId) return { ok: true, action: "invoice_paid_ignored" };

		const billingReason = String(data.billing_reason || "").toLowerCase();
		const isSubscriptionInvoice =
			billingReason !== "manual" &&
			String(data.metadata?.type || "") !== "overage";
		const period = data.lines?.data?.[0]?.period || null;

		const patch = {
			billing_status: "active",
			stripe_payment_status: "active",
			...(isSubscriptionInvoice
				? {
						images_used_month: 0,
						last_billed_images: 0,
						pending_overage_amount: 0,
						pending_overage_units: 0,
						...(period?.start
							? {
									billing_cycle_start: new Date(
										period.start * 1000,
									).toISOString(),
								}
							: {}),
						...(period?.end
							? { billing_cycle_end: new Date(period.end * 1000).toISOString() }
							: {}),
					}
				: {}),
		};

		await patchNuvemshopShopRecord({
			supabaseRequest,
			storeId,
			patch,
		});

		if (data.id) {
			await markStoreUsageChargesPaid({
				supabaseRequest,
				storeId,
				invoiceId: data.id,
			});
		}

		return {
			ok: true,
			action: "invoice_paid",
			storeId,
			usageReset: isSubscriptionInvoice,
		};
	}

	return { ok: true, action: "ignored", type };
}

export function buildStripeBillingSummary(shopRecord, extra = {}) {
	const annualAvailability = getAnnualPriceAvailability();
	return {
		configured: isStripeConfigured(),
		customerId: shopRecord?.stripe_customer_id || null,
		subscriptionId: shopRecord?.stripe_subscription_id || null,
		paymentStatus: shopRecord?.stripe_payment_status || null,
		hasPaymentMethod: Boolean(shopRecord?.stripe_customer_id),
		billingInterval: extra.billingInterval ?? null,
		annualAvailable: Object.values(annualAvailability).some(Boolean),
		annualAvailability,
	};
}

/**
 * Descobre o intervalo atual (mensal/anual) da assinatura Stripe da loja.
 * Retorna null quando nao ha assinatura ou a consulta falha.
 */
export async function resolveStoreBillingInterval(
	shopRecord,
	stripeClientOverride = null,
) {
	const subscriptionId = String(
		shopRecord?.stripe_subscription_id || "",
	).trim();
	if (!subscriptionId) return null;
	const stripe = stripeClientOverride || getStripeClient();
	if (!stripe) return null;
	try {
		const subscription = await stripe.subscriptions.retrieve(subscriptionId);
		return extractBillingIntervalFromSubscription(subscription);
	} catch (_error) {
		return null;
	}
}
