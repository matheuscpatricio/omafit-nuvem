import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

describe("billing_usage_charges RLS", () => {
	it("a migration nova liga RLS e revoga o acesso anonimo", () => {
		const sql = readFileSync(
			"supabase/migrations/20261214121000_billing_usage_charges_rls.sql",
			"utf8",
		);
		expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
		expect(sql).toContain("REVOKE ALL ON TABLE billing_usage_charges FROM anon, authenticated");
		expect(sql).not.toContain("DISABLE ROW LEVEL SECURITY");
	});
});
