import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlanDefinition } from "./billing-plans.js";
import {
	buildStripeBillingSummary,
	chargeStripeOverage,
	createStripeCheckoutSession,
	extractBillingIntervalFromSubscription,
	extractPlanIdFromSubscription,
	handleStripeWebhookEvent,
	mapStripeStatusToBillingStatus,
	resolveStoreBillingInterval,
	updateStripeSubscriptionPlan,
} from "./stripe-billing.js";
import {
	getAnnualPriceAvailability,
	getBillingIntervalForStripePriceId,
	getPlanIdForStripePriceId,
	getStripePriceIdForPlan,
	normalizeBillingInterval,
} from "./stripe-config.js";

function createMockSupabase(routes = {}) {
	const calls = [];
	const supabaseRequest = vi.fn(async (url, options = {}) => {
		const method = String(options.method || "GET").toUpperCase();
		const body = options.body ? JSON.parse(options.body) : null;
		calls.push({ url, method, body });

		for (const [pattern, handler] of Object.entries(routes)) {
			if (url.includes(pattern)) {
				const result =
					typeof handler === "function"
						? handler({ url, method, body })
						: handler;
				return {
					ok: true,
					json: async () => result,
					text: async () => JSON.stringify(result),
				};
			}
		}

		return {
			ok: true,
			json: async () => [{ shop_domain: "nuvemshop/12345", ...(body || {}) }],
			text: async () => "[]",
		};
	});
	return { supabaseRequest, calls };
}

describe("stripe-config reverse price lookup & scale support", () => {
	const envBackup = {};
	const keys = [
		"STRIPE_PRICE_GROWTH",
		"STRIPE_PRICE_PRO",
		"STRIPE_PRICE_SCALE",
		"STRIPE_PRICE_SCALE_BRL",
		"STRIPE_PRICE_ENTERPRISE",
	];

	beforeEach(() => {
		for (const key of keys) {
			envBackup[key] = process.env[key];
		}
		process.env.STRIPE_PRICE_GROWTH = "price_growth_usd";
		process.env.STRIPE_PRICE_PRO = "price_pro_usd";
		process.env.STRIPE_PRICE_SCALE = "price_scale_usd";
		process.env.STRIPE_PRICE_SCALE_BRL = "price_scale_brl";
		process.env.STRIPE_PRICE_ENTERPRISE = "price_enterprise_usd";
	});

	afterEach(() => {
		for (const key of keys) {
			if (envBackup[key] === undefined)
				Reflect.deleteProperty(process.env, key);
			else process.env[key] = envBackup[key];
		}
	});

	it("maps STRIPE_PRICE_SCALE in both directions", () => {
		expect(getStripePriceIdForPlan("scale")).toBe("price_scale_usd");
		expect(getPlanIdForStripePriceId("price_scale_usd")).toBe("scale");
		expect(getPlanIdForStripePriceId("price_scale_brl")).toBe("scale");
		expect(getPlanIdForStripePriceId("price_pro_usd")).toBe("pro");
		expect(getPlanIdForStripePriceId("price_unknown")).toBe("");
	});
});

describe("mapStripeStatusToBillingStatus (Supabase enum safety)", () => {
	it("never emits past_due and only returns valid billing_status_type values", () => {
		const validEnum = new Set([
			"pending",
			"active",
			"inactive",
			"cancelled",
			"manual",
		]);
		for (const status of [
			"active",
			"trialing",
			"past_due",
			"unpaid",
			"canceled",
			"incomplete",
			"incomplete_expired",
			"paused",
			"",
		]) {
			const mapped = mapStripeStatusToBillingStatus(status);
			expect(validEnum.has(mapped)).toBe(true);
		}
		expect(mapStripeStatusToBillingStatus("past_due")).toBe("inactive");
		expect(mapStripeStatusToBillingStatus("canceled")).toBe("cancelled");
		expect(mapStripeStatusToBillingStatus("trialing")).toBe("active");
	});
});

describe("handleStripeWebhookEvent", () => {
	const envBackup = {};

	beforeEach(() => {
		envBackup.STRIPE_PRICE_GROWTH = process.env.STRIPE_PRICE_GROWTH;
		envBackup.STRIPE_PRICE_SCALE = process.env.STRIPE_PRICE_SCALE;
		process.env.STRIPE_PRICE_GROWTH = "price_growth_usd";
		process.env.STRIPE_PRICE_SCALE = "price_scale_usd";
	});

	afterEach(() => {
		if (envBackup.STRIPE_PRICE_GROWTH === undefined)
			Reflect.deleteProperty(process.env, "STRIPE_PRICE_GROWTH");
		else process.env.STRIPE_PRICE_GROWTH = envBackup.STRIPE_PRICE_GROWTH;
		if (envBackup.STRIPE_PRICE_SCALE === undefined)
			Reflect.deleteProperty(process.env, "STRIPE_PRICE_SCALE");
		else process.env.STRIPE_PRICE_SCALE = envBackup.STRIPE_PRICE_SCALE;
	});

	it("resolves store_id from subscription_details.metadata on invoice.payment_failed and sets billing_status=inactive (never past_due), syncing nuvemshop_stores", async () => {
		const { supabaseRequest, calls } = createMockSupabase();
		const res = await handleStripeWebhookEvent(
			{
				type: "invoice.payment_failed",
				data: {
					object: {
						id: "in_fail_1",
						customer: "cus_123",
						metadata: {},
						subscription_details: {
							metadata: { store_id: "6215149" },
						},
					},
				},
			},
			{
				supabaseRequest,
				resolveSession: async () => null,
				loadLegacyShopRecord: async () => null,
				resolveUsdToBrlRate: async () => 5.7,
				convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
				getPlanDefinition,
			},
		);

		expect(res).toEqual({
			ok: true,
			action: "invoice_payment_failed",
			storeId: "6215149",
		});

		const shopPatch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(shopPatch?.body?.billing_status).toBe("inactive");
		expect(shopPatch?.body?.stripe_payment_status).toBe("past_due");

		const nuvemPatch = calls.find(
			(c) =>
				c.method === "PATCH" &&
				c.url.startsWith("nuvemshop_stores?store_id=eq.6215149"),
		);
		expect(nuvemPatch?.body?.billing_status).toBe("inactive");
		expect(nuvemPatch?.body?.stripe_payment_status).toBe("past_due");
	});

	it("resolves store_id via Supabase customer fallback on invoice.paid, resets monthly usage, and marks billing_usage_charges paid", async () => {
		const { supabaseRequest, calls } = createMockSupabase({
			"stripe_customer_id=eq.cus_fallback": [
				{ shop_domain: "nuvemshop/6994912" },
			],
		});

		const res = await handleStripeWebhookEvent(
			{
				type: "invoice.paid",
				data: {
					object: {
						id: "in_renew_42",
						customer: "cus_fallback",
						billing_reason: "subscription_cycle",
						metadata: {},
						lines: {
							data: [{ period: { start: 1735689600, end: 1738368000 } }],
						},
					},
				},
			},
			{
				supabaseRequest,
				resolveSession: async () => null,
				loadLegacyShopRecord: async () => null,
				resolveUsdToBrlRate: async () => 5.7,
				convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
				getPlanDefinition,
			},
		);

		expect(res).toEqual({
			ok: true,
			action: "invoice_paid",
			storeId: "6994912",
			usageReset: true,
		});

		const shopPatch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(shopPatch?.body?.billing_status).toBe("active");
		expect(shopPatch?.body?.images_used_month).toBe(0);
		expect(shopPatch?.body?.last_billed_images).toBe(0);
		expect(shopPatch?.body?.pending_overage_amount).toBe(0);
		expect(shopPatch?.body?.pending_overage_units).toBe(0);

		const chargePatch = calls.find(
			(c) =>
				c.method === "PATCH" &&
				c.url.startsWith("billing_usage_charges?store_id=eq.6994912"),
		);
		expect(chargePatch?.body).toEqual({
			status: "paid",
			stripe_invoice_id: "in_renew_42",
		});
	});

	it("derives upgraded planId from active price.id in customer.subscription.updated even if metadata.plan_id is stale", async () => {
		const { supabaseRequest, calls } = createMockSupabase();

		const res = await handleStripeWebhookEvent(
			{
				type: "customer.subscription.updated",
				data: {
					object: {
						id: "sub_portal_1",
						object: "subscription",
						customer: "cus_123",
						status: "active",
						metadata: { store_id: "6215149", plan_id: "growth" },
						items: {
							data: [
								{
									id: "si_1",
									price: { id: "price_scale_usd", currency: "usd" },
								},
							],
						},
						current_period_start: 1735689600,
						current_period_end: 1738368000,
					},
				},
			},
			{
				supabaseRequest,
				resolveSession: async () => null,
				loadLegacyShopRecord: async () => ({ plan: "growth" }),
				resolveUsdToBrlRate: async () => 5.7,
				convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
				getPlanDefinition,
			},
		);

		expect(res.ok).toBe(true);
		expect(res.planId).toBe("scale");

		const shopPatch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(shopPatch?.body?.plan).toBe("scale");
		expect(shopPatch?.body?.images_included).toBe(15000);
	});
});

describe("updateStripeSubscriptionPlan (no duplicate subscription)", () => {
	const envBackup = process.env.STRIPE_PRICE_PRO;

	beforeEach(() => {
		process.env.STRIPE_PRICE_PRO = "price_pro_usd";
	});

	afterEach(() => {
		if (envBackup === undefined)
			Reflect.deleteProperty(process.env, "STRIPE_PRICE_PRO");
		else process.env.STRIPE_PRICE_PRO = envBackup;
	});

	it("updates an active subscription in-place instead of creating a second checkout session", async () => {
		const { supabaseRequest, calls } = createMockSupabase();
		const mockStripe = {
			subscriptions: {
				retrieve: vi.fn(async () => ({
					id: "sub_active_1",
					status: "active",
					customer: "cus_1",
					metadata: { store_id: "6215149", plan_id: "growth" },
					items: {
						data: [{ id: "si_existing", price: { id: "price_growth_usd" } }],
					},
				})),
				update: vi.fn(async () => ({
					id: "sub_active_1",
					status: "active",
					customer: "cus_1",
					metadata: { store_id: "6215149", plan_id: "pro" },
					items: {
						data: [{ id: "si_existing", price: { id: "price_pro_usd" } }],
					},
					current_period_start: 1735689600,
					current_period_end: 1738368000,
				})),
			},
		};

		const result = await updateStripeSubscriptionPlan({
			storeId: "6215149",
			planId: "pro",
			subscriptionId: "sub_active_1",
			supabaseRequest,
			getPlanDefinition,
			convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
			usdRate: 5.7,
			stripeClientOverride: mockStripe,
		});

		expect(result.updated).toBe(true);
		expect(mockStripe.subscriptions.update).toHaveBeenCalledWith(
			"sub_active_1",
			expect.objectContaining({
				items: [{ id: "si_existing", price: "price_pro_usd" }],
				proration_behavior: "create_prorations",
			}),
		);
		const shopPatch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(shopPatch?.body?.plan).toBe("pro");
		expect(shopPatch?.body?.images_included).toBe(5000);
	});
});

describe("chargeStripeOverage (currency alignment + no micro-invoices)", () => {
	it("queues an invoiceItem in the subscription currency (USD) and updates billing_usage_charges without creating an immediate invoice", async () => {
		const { supabaseRequest, calls } = createMockSupabase();
		const mockStripe = {
			subscriptions: {
				retrieve: vi.fn(async () => ({
					id: "sub_usd_1",
					currency: "usd",
					items: { data: [{ price: { currency: "usd" } }] },
				})),
			},
			customers: {
				retrieve: vi.fn(async () => ({ id: "cus_usd_1", currency: "usd" })),
			},
			invoiceItems: {
				create: vi.fn(async (payload) => ({ id: "ii_overage_1", ...payload })),
			},
			invoices: {
				create: vi.fn(),
				finalizeInvoice: vi.fn(),
				pay: vi.fn(),
			},
		};

		const result = await chargeStripeOverage({
			storeId: "6215149",
			shopRecord: {
				billing_mode: "stripe",
				stripe_customer_id: "cus_usd_1",
				stripe_subscription_id: "sub_usd_1",
			},
			amountBrl: 0.68,
			amountUsd: 0.12,
			units: 1,
			description: "Sessao extra de try-on Omafit",
			predictionId: "pred_1",
			chargeId: 99,
			supabaseRequest,
			stripeClientOverride: mockStripe,
		});

		expect(result).toEqual({
			ok: true,
			invoiceItemId: "ii_overage_1",
			status: "queued",
			amount: 0.12,
			currency: "USD",
			units: 1,
		});
		expect(mockStripe.invoiceItems.create).toHaveBeenCalledWith(
			expect.objectContaining({
				customer: "cus_usd_1",
				subscription: "sub_usd_1",
				amount: 12,
				currency: "usd",
			}),
		);
		expect(mockStripe.invoices.create).not.toHaveBeenCalled();

		const chargePatch = calls.find(
			(c) =>
				c.method === "PATCH" &&
				c.url.includes("billing_usage_charges?id=eq.99"),
		);
		expect(chargePatch?.body).toEqual({
			status: "queued",
			amount: 0.12,
			currency: "USD",
			stripe_invoice_id: "ii_overage_1",
		});
	});
});

const ANNUAL_ENV_KEYS = [
	"STRIPE_PRICE_GROWTH",
	"STRIPE_PRICE_GROWTH_BRL",
	"STRIPE_PRICE_PRO",
	"STRIPE_PRICE_PRO_BRL",
	"STRIPE_PRICE_SCALE",
	"STRIPE_PRICE_SCALE_BRL",
	"STRIPE_PRICE_ENTERPRISE",
	"STRIPE_PRICE_ENTERPRISE_BRL",
	"STRIPE_PRICE_GROWTH_ANNUAL",
	"STRIPE_PRICE_GROWTH_ANNUAL_BRL",
	"STRIPE_PRICE_PRO_ANNUAL",
	"STRIPE_PRICE_PRO_ANNUAL_BRL",
	"STRIPE_PRICE_SCALE_ANNUAL",
	"STRIPE_PRICE_SCALE_ANNUAL_BRL",
	"STRIPE_PRICE_ENTERPRISE_ANNUAL",
	"STRIPE_PRICE_ENTERPRISE_ANNUAL_BRL",
];

function backupEnv(keys) {
	const backup = {};
	for (const key of keys) backup[key] = process.env[key];
	return backup;
}

function restoreEnv(backup) {
	for (const [key, value] of Object.entries(backup)) {
		if (value === undefined) Reflect.deleteProperty(process.env, key);
		else process.env[key] = value;
	}
}

function setAnnualCatalogEnv() {
	for (const key of ANNUAL_ENV_KEYS) Reflect.deleteProperty(process.env, key);
	for (const plan of ["GROWTH", "PRO", "SCALE", "ENTERPRISE"]) {
		const id = plan.toLowerCase();
		process.env[`STRIPE_PRICE_${plan}`] = `price_${id}_usd`;
		process.env[`STRIPE_PRICE_${plan}_BRL`] = `price_${id}_brl`;
		process.env[`STRIPE_PRICE_${plan}_ANNUAL`] = `price_${id}_annual_usd`;
		process.env[`STRIPE_PRICE_${plan}_ANNUAL_BRL`] = `price_${id}_annual_brl`;
	}
}

describe("stripe-config annual price resolution", () => {
	let backup;
	beforeEach(() => {
		backup = backupEnv(ANNUAL_ENV_KEYS);
		setAnnualCatalogEnv();
	});
	afterEach(() => restoreEnv(backup));

	it("resolves monthly and annual price IDs (USD default, BRL preferred when requested)", () => {
		for (const plan of ["growth", "pro", "scale", "enterprise"]) {
			// backwards compatible: no interval => monthly
			expect(getStripePriceIdForPlan(plan)).toBe(`price_${plan}_usd`);
			expect(getStripePriceIdForPlan(plan, "monthly")).toBe(
				`price_${plan}_usd`,
			);
			expect(getStripePriceIdForPlan(plan, "annual")).toBe(
				`price_${plan}_annual_usd`,
			);
			expect(getStripePriceIdForPlan(plan, "annual", { currency: "brl" })).toBe(
				`price_${plan}_annual_brl`,
			);
			expect(
				getStripePriceIdForPlan(plan, "monthly", { currency: "brl" }),
			).toBe(`price_${plan}_brl`);
		}
	});

	it("falls back to the BRL annual key when only the BRL annual price is configured", () => {
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_PRO_ANNUAL");
		expect(getStripePriceIdForPlan("pro", "annual")).toBe(
			"price_pro_annual_brl",
		);
	});

	it("does not fall back to the monthly price when the annual price is missing", () => {
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_SCALE_ANNUAL");
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_SCALE_ANNUAL_BRL");
		expect(getStripePriceIdForPlan("scale", "annual")).toBe("");
		expect(getStripePriceIdForPlan("scale")).toBe("price_scale_usd");
	});

	it("maps annual price IDs (USD and BRL) back to plan and interval", () => {
		for (const plan of ["growth", "pro", "scale", "enterprise"]) {
			expect(getPlanIdForStripePriceId(`price_${plan}_annual_usd`)).toBe(plan);
			expect(getPlanIdForStripePriceId(`price_${plan}_annual_brl`)).toBe(plan);
			expect(
				getBillingIntervalForStripePriceId(`price_${plan}_annual_usd`),
			).toBe("annual");
			expect(
				getBillingIntervalForStripePriceId(`price_${plan}_annual_brl`),
			).toBe("annual");
			expect(getBillingIntervalForStripePriceId(`price_${plan}_usd`)).toBe(
				"monthly",
			);
			expect(getBillingIntervalForStripePriceId(`price_${plan}_brl`)).toBe(
				"monthly",
			);
		}
		expect(getBillingIntervalForStripePriceId("price_unknown")).toBeNull();
		expect(getBillingIntervalForStripePriceId("")).toBeNull();
	});

	it("normalizes interval aliases and rejects unknown values", () => {
		expect(normalizeBillingInterval(undefined)).toBe("monthly");
		expect(normalizeBillingInterval("")).toBe("monthly");
		expect(normalizeBillingInterval("Annual")).toBe("annual");
		expect(normalizeBillingInterval("year")).toBe("annual");
		expect(normalizeBillingInterval("weekly")).toBeNull();
	});

	it("reports annual availability per plan", () => {
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_ENTERPRISE_ANNUAL");
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_ENTERPRISE_ANNUAL_BRL");
		expect(getAnnualPriceAvailability()).toEqual({
			growth: true,
			pro: true,
			scale: true,
			enterprise: false,
		});
		const summary = buildStripeBillingSummary({
			stripe_subscription_id: "sub_1",
		});
		expect(summary.annualAvailable).toBe(true);
		expect(summary.billingInterval).toBeNull();
	});
});

describe("annual checkout and in-place subscription update", () => {
	let backup;
	beforeEach(() => {
		backup = backupEnv(ANNUAL_ENV_KEYS);
		setAnnualCatalogEnv();
	});
	afterEach(() => restoreEnv(backup));

	it("creates a Checkout Session with the annual price and billing_interval metadata", async () => {
		const { supabaseRequest } = createMockSupabase();
		const mockStripe = {
			customers: {
				create: vi.fn(async () => ({ id: "cus_new" })),
				retrieve: vi.fn(),
			},
			checkout: {
				sessions: {
					create: vi.fn(async (payload) => ({
						id: "cs_annual",
						url: "https://checkout.stripe.test/cs_annual",
						...payload,
					})),
				},
			},
		};

		const result = await createStripeCheckoutSession({
			storeId: "6215149",
			planId: "growth",
			billingInterval: "annual",
			successUrl: "https://example.test/success",
			cancelUrl: "https://example.test/cancel",
			supabaseRequest,
			stripeClientOverride: mockStripe,
		});

		expect(result.interval).toBe("annual");
		expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: "subscription",
				line_items: [{ price: "price_growth_annual_usd", quantity: 1 }],
				metadata: expect.objectContaining({
					plan_id: "growth",
					billing_interval: "annual",
				}),
				subscription_data: expect.objectContaining({
					trial_period_days: 14,
					metadata: expect.objectContaining({ billing_interval: "annual" }),
				}),
			}),
		);
	});

	it("keeps monthly checkout as default when no interval is passed", async () => {
		const { supabaseRequest } = createMockSupabase();
		const mockStripe = {
			customers: { create: vi.fn(async () => ({ id: "cus_new" })) },
			checkout: {
				sessions: { create: vi.fn(async () => ({ id: "cs_monthly" })) },
			},
		};
		await createStripeCheckoutSession({
			storeId: "6215149",
			planId: "pro",
			successUrl: "https://example.test/success",
			cancelUrl: "https://example.test/cancel",
			supabaseRequest,
			stripeClientOverride: mockStripe,
		});
		expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
			expect.objectContaining({
				line_items: [{ price: "price_pro_usd", quantity: 1 }],
				metadata: expect.objectContaining({ billing_interval: "monthly" }),
			}),
		);
	});

	it("returns an explicit error when annual is requested but the annual price is not configured", async () => {
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_SCALE_ANNUAL");
		Reflect.deleteProperty(process.env, "STRIPE_PRICE_SCALE_ANNUAL_BRL");
		const { supabaseRequest } = createMockSupabase();
		const mockStripe = {
			customers: { create: vi.fn(async () => ({ id: "cus_new" })) },
			checkout: { sessions: { create: vi.fn() } },
			subscriptions: { retrieve: vi.fn(), update: vi.fn() },
		};

		await expect(
			createStripeCheckoutSession({
				storeId: "6215149",
				planId: "scale",
				interval: "annual",
				successUrl: "https://example.test/success",
				cancelUrl: "https://example.test/cancel",
				supabaseRequest,
				stripeClientOverride: mockStripe,
			}),
		).rejects.toMatchObject({
			code: "annual_price_not_configured",
			statusCode: 400,
		});
		expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();

		await expect(
			updateStripeSubscriptionPlan({
				storeId: "6215149",
				planId: "scale",
				billingInterval: "annual",
				subscriptionId: "sub_active_1",
				supabaseRequest,
				getPlanDefinition,
				convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
				usdRate: 5.7,
				stripeClientOverride: {
					...mockStripe,
					subscriptions: {
						retrieve: vi.fn(async () => ({
							id: "sub_active_1",
							status: "active",
							customer: "cus_1",
							items: {
								data: [
									{
										id: "si_existing",
										price: { id: "price_scale_usd", currency: "usd" },
									},
								],
							},
						})),
						update: vi.fn(),
					},
				},
			}),
		).rejects.toMatchObject({ code: "annual_price_not_configured" });
	});

	it("rejects an invalid interval", async () => {
		const { supabaseRequest } = createMockSupabase();
		await expect(
			createStripeCheckoutSession({
				storeId: "6215149",
				planId: "growth",
				billingInterval: "weekly",
				successUrl: "https://example.test/success",
				cancelUrl: "https://example.test/cancel",
				supabaseRequest,
				stripeClientOverride: { checkout: { sessions: { create: vi.fn() } } },
			}),
		).rejects.toMatchObject({
			code: "invalid_billing_interval",
			statusCode: 400,
		});
	});

	it("switches an active monthly BRL subscription to annual in place, keeping BRL", async () => {
		const { supabaseRequest, calls } = createMockSupabase();
		const mockStripe = {
			subscriptions: {
				retrieve: vi.fn(async () => ({
					id: "sub_active_1",
					status: "active",
					customer: "cus_1",
					metadata: { store_id: "6215149", plan_id: "growth" },
					items: {
						data: [
							{
								id: "si_existing",
								price: { id: "price_growth_brl", currency: "brl" },
							},
						],
					},
				})),
				update: vi.fn(async () => ({
					id: "sub_active_1",
					status: "active",
					customer: "cus_1",
					items: {
						data: [
							{
								id: "si_existing",
								price: { id: "price_growth_annual_brl", currency: "brl" },
							},
						],
					},
				})),
			},
			checkout: { sessions: { create: vi.fn() } },
		};

		const result = await updateStripeSubscriptionPlan({
			storeId: "6215149",
			planId: "growth",
			interval: "annual",
			subscriptionId: "sub_active_1",
			supabaseRequest,
			getPlanDefinition,
			convertUsdToBrl: (v, r) => Number((v * r).toFixed(2)),
			usdRate: 5.7,
			stripeClientOverride: mockStripe,
		});

		expect(result.updated).toBe(true);
		expect(result.interval).toBe("annual");
		expect(mockStripe.subscriptions.update).toHaveBeenCalledWith(
			"sub_active_1",
			expect.objectContaining({
				items: [{ id: "si_existing", price: "price_growth_annual_brl" }],
				metadata: expect.objectContaining({
					plan_id: "growth",
					billing_interval: "annual",
				}),
			}),
		);
		expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
		const shopPatch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(shopPatch?.body?.plan).toBe("growth");
	});

	it("derives plan and annual interval from the subscription price", async () => {
		expect(
			extractPlanIdFromSubscription({
				items: { data: [{ price: { id: "price_pro_annual_usd" } }] },
				metadata: { plan_id: "growth" },
			}),
		).toBe("pro");
		expect(
			extractBillingIntervalFromSubscription({
				items: { data: [{ price: { id: "price_pro_annual_brl" } }] },
			}),
		).toBe("annual");
		expect(
			extractBillingIntervalFromSubscription({
				items: {
					data: [
						{
							price: { id: "price_unmapped", recurring: { interval: "year" } },
						},
					],
				},
			}),
		).toBe("annual");

		const interval = await resolveStoreBillingInterval(
			{ stripe_subscription_id: "sub_annual" },
			{
				subscriptions: {
					retrieve: vi.fn(async () => ({
						id: "sub_annual",
						items: { data: [{ price: { id: "price_scale_annual_usd" } }] },
					})),
				},
			},
		);
		expect(interval).toBe("annual");
		expect(await resolveStoreBillingInterval({})).toBeNull();
	});
});
