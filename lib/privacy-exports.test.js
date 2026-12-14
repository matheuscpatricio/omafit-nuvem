import { mkdirSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
	clearPrivacyExports,
	listPrivacyExportsForStore,
	savePrivacyExport,
} from "./privacy-exports.js";

describe("privacy exports", () => {
	it("guarda o pedido da loja e apaga no store redact", () => {
		const dir = join(tmpdir(), `privacy-exports-${Date.now()}`);
		mkdirSync(dir, { recursive: true });
		const filePath = join(dir, "exports.json");
		savePrivacyExport(filePath, "15", {
			requestId: "456",
			customerId: "1",
			createdAt: "2026-12-14T00:00:00.000Z",
			sessions: [{ id: "s1" }],
			measurements: [],
		});
		expect(listPrivacyExportsForStore(filePath, "15")).toHaveLength(1);
		expect(listPrivacyExportsForStore(filePath, "99")).toHaveLength(0);
		clearPrivacyExports(filePath, "15");
		expect(listPrivacyExportsForStore(filePath, "15")).toHaveLength(0);
		expect(readFileSync(filePath, "utf8")).not.toContain("456");
		rmSync(dir, { recursive: true, force: true });
	});
});
