
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getReengagementAdminState } from "./reengagement.js";

describe("contagem de vendas recuperadas no painel", () => {
	beforeEach(() => {
		vi.stubEnv("SUPABASE_URL", "https://mock.supabase.local");
		vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "mock-service-role-key");
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	it("conta como recuperados somente os contatos agrupados exibidos na lista", async () => {
		const row = (id, day, status, contact) => ({
			id,
			shop_domain: "nuvemshop/123",
			shopper_id: contact,
			email_masked: contact + "@example.com",
			contact_email_hash: contact,
			product_title: "Vestido",
			tryon_at: "2026-12-" + day + "T10:00:00Z",
			status,
		});
		const rows = [
			row("1", "30", "recovered", "ana"),
			row("2", "29", "recovered", "ana"),
			row("3", "30", "abandoned", "bia"),
			row("4", "28", "recovered", "bia"),
		];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input) => {
				const url = String(input);
				if (!url.startsWith("https://mock.supabase.local")) {
					throw new Error("Unexpected request");
				}
				const data = url.includes("/rest/v1/abandoned_tryons?shop_domain=eq.nuvemshop%2F123&") &&
					url.includes("order=tryon_at.desc")
					? rows
					: [];
				return new Response(JSON.stringify(data), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}),
		);
		const state = await getReengagementAdminState("nuvemshop/123", {
			periodDays: "all",
			status: "all",
		});
		expect(state.emailItems).toHaveLength(2);
		expect(state.emailItems.map((item) => item.status)).toEqual(["recovered", "abandoned"]);
		expect(state.counts.recovered).toBe(1);
	});
});
