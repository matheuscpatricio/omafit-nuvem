import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	clearAnnualUsageIntervalCache,
	currentMonthlyWindowStart,
	refreshAnnualSubscriptionMonthlyUsage,
} from "./annual-usage-reset.js";
import { getPlanDefinition } from "./billing-plans.js";
import { handleStripeWebhookEvent } from "./stripe-billing.js";

const ENV_KEYS = [
	"STRIPE_PRICE_GROWTH",
	"STRIPE_PRICE_GROWTH_ANNUAL",
	"STRIPE_PRICE_PRO",
];

function createDb({ compatRow = null } = {}) {
	const calls = [];
	const state = { compatRow: compatRow ? { ...compatRow } : null };
	const supabaseRequest = vi.fn(async (url, options = {}) => {
		const method = String(options.method || "GET").toUpperCase();
		const body = options.body ? JSON.parse(options.body) : null;
		calls.push({ url, method, body });
		let result = [];
		if (url.startsWith("shopify_shops?shop_domain=eq.") && method === "GET") {
			result = state.compatRow ? [state.compatRow] : [];
		} else if (
			url.startsWith("shopify_shops?shop_domain=eq.") &&
			method === "PATCH"
		) {
			if (state.compatRow) {
				state.compatRow = { ...state.compatRow, ...body };
				result = [state.compatRow];
			}
		} else if (
			url.startsWith("shopify_shops?on_conflict=shop_domain") &&
			method === "POST"
		) {
			state.compatRow = { ...(state.compatRow || {}), ...body[0] };
			result = [state.compatRow];
		} else if (url.startsWith("nuvemshop_stores?") && method === "PATCH") {
			result = [{ store_id: 6215149, ...body }];
		} else if (
			url.startsWith("shopify_shops?") ||
			url.startsWith("nuvemshop_stores?")
		) {
			result = [{ shop_domain: "nuvemshop/6215149", ...(body || {}) }];
		}
		return {
			ok: true,
			json: async () => result,
			text: async () => JSON.stringify(result),
		};
	});
	return { supabaseRequest, calls, state };
}

function stripeWith(priceId, periodStart, periodEnd) {
	return {
		subscriptions: {
			retrieve: vi.fn(async () => ({
				id: "sub_1",
				status: "active",
				items: {
					data: [
						{
							price: { id: priceId },
							current_period_start: Math.floor(periodStart.getTime() / 1000),
							current_period_end: Math.floor(periodEnd.getTime() / 1000),
						},
					],
				},
			})),
		},
	};
}

const annualStart = new Date("2026-01-15T10:00:00.000Z");
const annualEnd = new Date("2027-01-15T10:00:00.000Z");

function annualRecord(overrides = {}) {
	return {
		store_id: "6215149",
		plan: "growth",
		billing_mode: "stripe",
		stripe_subscription_id: "sub_1",
		images_used_month: 750,
		pending_overage_amount: 12,
		pending_overage_units: 3,
		...overrides,
	};
}

describe("annual subscription monthly quota reset", () => {
	const backup = {};
	beforeEach(() => {
		for (const key of ENV_KEYS) backup[key] = process.env[key];
		process.env.STRIPE_PRICE_GROWTH = "price_growth_usd";
		process.env.STRIPE_PRICE_GROWTH_ANNUAL = "price_growth_annual_usd";
		process.env.STRIPE_PRICE_PRO = "price_pro_usd";
		clearAnnualUsageIntervalCache();
	});
	afterEach(() => {
		for (const key of ENV_KEYS) {
			if (backup[key] === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = backup[key];
		}
		clearAnnualUsageIntervalCache();
	});

	it("computes monthly cycle windows from the anchor day", () => {
		expect(
			currentMonthlyWindowStart(
				annualStart,
				new Date("2026-02-10T00:00:00Z"),
			).toISOString(),
		).toBe(annualStart.toISOString());
		expect(
			currentMonthlyWindowStart(
				annualStart,
				new Date("2026-02-15T10:00:00Z"),
			).toISOString(),
		).toBe("2026-02-15T10:00:00.000Z");
		expect(
			currentMonthlyWindowStart(
				annualStart,
				new Date("2026-05-20T00:00:00Z"),
			).toISOString(),
		).toBe("2026-05-15T10:00:00.000Z");
	});

	it("same cycle month: does not reset usage", async () => {
		const db = createDb({
			compatRow: {
				shop_domain: "nuvemshop/6215149",
				billing_cycle_start: annualStart.toISOString(),
				billing_cycle_end: annualEnd.toISOString(),
				images_used_month: 750,
				last_billed_images: 5,
			},
		});
		const result = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord(),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-02-14T23:00:00Z"),
			stripeClientOverride: stripeWith(
				"price_growth_annual_usd",
				annualStart,
				annualEnd,
			),
		});
		expect(result.images_used_month).toBe(750);
		expect(db.calls.some((c) => c.method === "PATCH")).toBe(false);
	});

	it("new cycle month: resets images_used_month and last_billed_images and advances the marker", async () => {
		const db = createDb({
			compatRow: {
				shop_domain: "nuvemshop/6215149",
				billing_cycle_start: annualStart.toISOString(),
				billing_cycle_end: annualEnd.toISOString(),
				images_used_month: 750,
				last_billed_images: 5,
			},
		});
		const result = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord(),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-02-16T00:00:00Z"),
			stripeClientOverride: stripeWith(
				"price_growth_annual_usd",
				annualStart,
				annualEnd,
			),
		});

		expect(result.images_used_month).toBe(0);
		expect(result.last_billed_images).toBe(0);
		expect(result.billing_cycle_start).toBe("2026-02-15T10:00:00.000Z");
		// pending overage is only settled by the annual invoice
		expect(result.pending_overage_units).toBe(3);

		const compatPatch = db.calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(compatPatch?.body).toMatchObject({
			images_used_month: 0,
			last_billed_images: 0,
			billing_cycle_start: "2026-02-15T10:00:00.000Z",
		});
		const storePatch = db.calls.find(
			(c) =>
				c.method === "PATCH" &&
				c.url.startsWith("nuvemshop_stores?store_id=eq.6215149"),
		);
		expect(storePatch?.body?.images_used_month).toBe(0);

		// Next read in the same new month does not reset again.
		const second = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord({ images_used_month: 4 }),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-03-01T00:00:00Z"),
			stripeClientOverride: stripeWith(
				"price_growth_annual_usd",
				annualStart,
				annualEnd,
			),
		});
		expect(second.images_used_month).toBe(4);
	});

	it("creates the nuvemshop/{storeId} marker row when shopify_shops has none", async () => {
		const db = createDb({ compatRow: null });
		const stripe = stripeWith(
			"price_growth_annual_usd",
			annualStart,
			annualEnd,
		);
		const first = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord(),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-01-20T00:00:00Z"),
			stripeClientOverride: stripe,
		});
		expect(first.images_used_month).toBe(750);
		expect(db.state.compatRow?.billing_cycle_start).toBe(
			annualStart.toISOString(),
		);

		const later = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord(),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-03-20T00:00:00Z"),
			stripeClientOverride: stripe,
		});
		expect(later.images_used_month).toBe(0);
		expect(db.state.compatRow?.billing_cycle_start).toBe(
			"2026-03-15T10:00:00.000Z",
		);
	});

	it("monthly subscription: does not reset lazily even after a month", async () => {
		const start = new Date("2026-01-15T10:00:00.000Z");
		const end = new Date("2026-02-15T10:00:00.000Z");
		const db = createDb({
			compatRow: {
				shop_domain: "nuvemshop/6215149",
				billing_cycle_start: start.toISOString(),
				billing_cycle_end: end.toISOString(),
			},
		});
		const result = await refreshAnnualSubscriptionMonthlyUsage({
			storeId: "6215149",
			shopRecord: annualRecord(),
			supabaseRequest: db.supabaseRequest,
			now: new Date("2026-03-20T00:00:00Z"),
			stripeClientOverride: stripeWith("price_growth_usd", start, end),
		});
		expect(result.images_used_month).toBe(750);
		expect(db.calls.some((c) => c.method !== "GET")).toBe(false);
	});

	it("monthly subscription still resets on invoice.paid", async () => {
		const calls = [];
		const supabaseRequest = vi.fn(async (url, options = {}) => {
			const body = options.body ? JSON.parse(options.body) : null;
			calls.push({
				url,
				method: String(options.method || "GET").toUpperCase(),
				body,
			});
			return {
				ok: true,
				json: async () => [
					{ shop_domain: "nuvemshop/6215149", ...(body || {}) },
				],
				text: async () => "[]",
			};
		});
		const res = await handleStripeWebhookEvent(
			{
				type: "invoice.paid",
				data: {
					object: {
						id: "in_monthly",
						customer: "cus_1",
						billing_reason: "subscription_cycle",
						subscription_details: { metadata: { store_id: "6215149" } },
						lines: {
							data: [{ period: { start: 1771150800, end: 1773568800 } }],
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
		expect(res.usageReset).toBe(true);
		const patch = calls.find(
			(c) => c.method === "PATCH" && c.url.startsWith("shopify_shops?"),
		);
		expect(patch?.body?.images_used_month).toBe(0);
		expect(patch?.body?.last_billed_images).toBe(0);
	});
});
