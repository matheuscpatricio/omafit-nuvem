import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlanDefinition } from "./billing-plans.js";
import {
	chargeStripeOverage,
	handleStripeWebhookEvent,
	mapStripeStatusToBillingStatus,
	updateStripeSubscriptionPlan,
} from "./stripe-billing.js";
import {
	getPlanIdForStripePriceId,
	getStripePriceIdForPlan,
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
