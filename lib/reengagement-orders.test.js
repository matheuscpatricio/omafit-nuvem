
import fs from "node:fs";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashContactValue } from "./reengagement-sync.js";
import { markNuvemshopAbandonedTryonsRecovered } from "./reengagement-orders.js";

let rows;
const emailHash = () => hashContactValue("cliente@example.com");

function abandoned(id, overrides = {}) {
	return {
		id,
		shop_domain: "nuvemshop/123",
		status: "abandoned",
		contact_email_hash: emailHash(),
		contact_phone_hash: null,
		tryon_at: "2026-12-30T10:00:00Z",
		...overrides,
	};
}

async function supabaseRequest(path, options) {
	expect(options.method).toBe("PATCH");
	const params = new URLSearchParams(path.split("?")[1]);
	const shop = params.get("shop_domain").slice(3);
	const status = params.get("status").slice(3);
	const or = params.get("or").slice(1, -1);
	const matches = or.split(",").map((part) => {
		const [field, , value] = part.split(".");
		return [field, value];
	});
	const patch = JSON.parse(options.body);
	const updated = [];
	for (const row of rows) {
		if (
			row.shop_domain === shop &&
			row.status === status &&
			matches.some(([field, value]) => row[field] === value)
		) {
			Object.assign(row, patch);
			updated.push({ id: row.id });
		}
	}
	return new Response(JSON.stringify(updated), { status: 200 });
}

function webhookHandler(order) {
	const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
	const start = source.indexOf('if (payload.event === "order/paid" && storeId) {');
	const end = source.indexOf("const complianceKind = classifyNuvemshopCompliance(payload);", start);
	if (start < 0 || end < 0) throw new Error("Order webhook block not found");
	const context = {
		payload: { event: "order/paid", store_id: "123", id: order.id },
		storeId: "123",
		resolveSession: async () => ({ accessToken: "mock", store: { url: "https://loja.example.com" } }),
		nuvemshopApi: async () => new Response(JSON.stringify(order), { status: 200 }),
		getCanonicalShopKey: (id) => "nuvemshop/" + id,
		normalizeStoreUrl: (url) => url,
		upsertOmafitOrderAnalytics: vi.fn(async () => {}),
		supabaseRequest,
		supabaseDelete: async () => {},
		markNuvemshopAbandonedTryonsRecovered,
	};
	return vm.runInNewContext("(async () => {" + source.slice(start, end) + "})", context)();
}

beforeEach(() => {
	vi.stubEnv("OMAFIT_CONTACT_HASH_SECRET", "mock-contact-secret");
	rows = [];
});
afterEach(() => {
	vi.unstubAllEnvs();
});

describe("pedido pago da Nuvemshop e recuperação de vendas", () => {
	it("marca como recuperados os abandonos anteriores do mesmo cliente na mesma loja", async () => {
		rows = [
			abandoned("1"),
			abandoned("2"),
			abandoned("outra-loja", { shop_domain: "nuvemshop/999" }),
			abandoned("outro-cliente", { contact_email_hash: hashContactValue("outro@example.com") }),
			abandoned("descadastrado", { status: "unsubscribed" }),
		];
		const order = {
			id: 500,
			contact_email: "  CLIENTE@example.com ",
			created_at: "2026-12-30T12:00:00Z",
		};
		await webhookHandler(order);
		for (const row of rows.slice(0, 2)) {
			expect(row).toMatchObject({
				status: "recovered",
				recovered_order_id: "500",
				recovered_at: "2026-12-30T12:00:00Z",
			});
		}
		expect(rows.slice(2).map((row) => row.status)).toEqual([
			"abandoned",
			"abandoned",
			"unsubscribed",
		]);

		await webhookHandler({ ...order, id: 501 });
		expect(rows[0].recovered_order_id).toBe("500");
	});

	it("não marca nada quando o pedido pago não corresponde a um abandono", async () => {
		rows = [abandoned("1", { contact_email_hash: hashContactValue("outro@example.com") })];
		const before = structuredClone(rows);
		await webhookHandler({ id: 502, contact_email: "cliente@example.com" });
		expect(rows).toEqual(before);

		rows = [];
		const result = await markNuvemshopAbandonedTryonsRecovered({
			shopKey: "nuvemshop/123",
			orderId: 503,
			order: { contact_email: "cliente@example.com" },
			supabaseRequest,
		});
		expect(result).toEqual({ ok: true, updated: 0 });
	});

	it("encontra o cliente pelo telefone brasileiro informado no pedido", async () => {
		rows = [
			abandoned("1", {
				contact_email_hash: null,
				contact_phone_hash: hashContactValue("+5511988887777"),
			}),
		];
		await webhookHandler({ id: 504, contact_phone: "(11) 98888-7777" });
		expect(rows[0].status).toBe("recovered");
	});
});
