import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function extractFunction(source: string, name: string): string {
	const start = source.indexOf(`function ${name}(`);
	if (start < 0) throw new Error(`missing ${name}`);
	let depth = 0;
	for (let i = source.indexOf("{", start); i < source.length; i += 1) {
		if (source[i] === "{") depth += 1;
		if (source[i] === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(start, i + 1);
		}
	}
	throw new Error("unbalanced");
}

function loadMessages(source: string, docLang: string) {
	const dictStart = source.indexOf("type OmafitBridgeLanguage");
	const fnStart = source.indexOf("function omafitSizeMessage(");
	const dictEnd = source.indexOf("\n}\n", fnStart) + 3;
	const code = ts.transpileModule(source.slice(dictStart, dictEnd), {
		compilerOptions: { target: ts.ScriptTarget.ES2020 },
	}).outputText;
	const context: Record<string, unknown> = { document: { documentElement: { lang: docLang } } };
	vm.createContext(context);
	vm.runInContext(`${code}\nthis.msg = omafitSizeMessage;`, context);
	return context.msg as (key: string, message: unknown) => string;
}

describe("Nuvemshop bridge size messages are localized", () => {
	for (const file of ["../storefront-legacy.ts", "../storefront-legacy-footwear.ts", "../main.tsx"]) {
		it(`localizes messages in ${file}`, () => {
			const source = read(file);
			const msg = loadMessages(source, "");
			expect(msg("choose", { metadata: { language: "en" } })).toBe("Choose a size before adding to cart.");
			expect(msg("unavailable", { metadata: { language: "es-AR" } })).toBe(
				"Elige una talla disponible antes de agregar al carrito.",
			);
			expect(msg("choose", { metadata: { language: "pt-BR" } })).toBe(
				"Escolha um tamanho antes de adicionar ao carrinho.",
			);
			expect(msg("choose", {})).toBe("Escolha um tamanho antes de adicionar ao carrinho.");
			expect(msg("choose", { metadata: { language: "fr" } })).toBe("Escolha um tamanho antes de adicionar ao carrinho.");
			expect(source).not.toContain(`postCartResult(false, "Escolha`);
			expect(extractFunction(source, "resolveBridgeLanguage")).toContain("document.documentElement");
		});
	}

	it("uses the page language when the widget did not send one", () => {
		const msg = loadMessages(read("../storefront-legacy.ts"), "en-US");
		expect(msg("choose", {})).toBe("Choose a size before adding to cart.");
	});
});

describe("stylist suggested-product cards follow the size choice rule", () => {
	it("uses decideCartSize and asks for a size instead of the first available variant", () => {
		const widget = read("../widget-app/TryOnWidget.tsx");
		const start = widget.indexOf("const handleSuggestedProductAddToCart = async");
		const handler = widget.slice(start, widget.indexOf("const callGPTAssistant", start));
		expect(handler).toContain("decideCartSize({");
		expect(handler).toContain("sizeDecision.action === 'choose'");
		expect(handler).toContain("suggestedHandle: h");
		expect(handler).not.toContain("firstAvailable");
		expect(widget).toContain("pendingSizeChoice.suggestedHandle");
	});
});
