// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const hooks = vi.hoisted(() => ({
	slots: [],
	cursor: 0,
	effects: [],
	dirty: false,
	i18n: null,
}));
vi.mock("react", async (importOriginal) => {
	const actual = await importOriginal();
	const slot = (init) => {
		const i = hooks.cursor++;
		if (!(i in hooks.slots)) hooks.slots[i] = init();
		return hooks.slots[i];
	};
	const same = (a, b) =>
		Boolean(
			a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])),
		);
	const mocked = {
		...actual,
		useState: (init) => {
			const s = slot(() => ({
				value: typeof init === "function" ? init() : init,
			}));
			if (!s.set) {
				s.set = (next) => {
					const value = typeof next === "function" ? next(s.value) : next;
					if (!Object.is(value, s.value)) {
						s.value = value;
						hooks.dirty = true;
					}
				};
			}
			return [s.value, s.set];
		},
		useRef: (init) => slot(() => ({ current: init })),
		useCallback: (fn, deps) => {
			const s = slot(() => ({ fn, deps }));
			if (!same(s.deps, deps)) {
				s.fn = fn;
				s.deps = deps;
			}
			return s.fn;
		},
		useMemo: (fn, deps) => {
			const s = slot(() => ({ value: fn(), deps }));
			if (!same(s.deps, deps)) {
				s.value = fn();
				s.deps = deps;
			}
			return s.value;
		},
		useEffect: (fn, deps) => {
			const s = slot(() => ({ deps: undefined, first: true }));
			if (s.first || !same(s.deps, deps)) {
				s.first = false;
				s.deps = deps;
				hooks.effects.push(fn);
			}
		},
	};
	return { ...mocked, default: mocked };
});

vi.mock("./i18n", async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, useI18n: () => hooks.i18n };
});
import { Button, DataTable, Link, TextField } from "@shopify/polaris";
import { KlaviyoIntegration } from "./KlaviyoIntegration";

let tree;
let calls;
let loadFails;
let actionError;
function render() {
	hooks.cursor = 0;
	hooks.dirty = false;
	tree = KlaviyoIntegration({
		withStoreQuery: (path) => `${path}?store_id=123`,
	});
	for (const effect of hooks.effects.splice(0)) effect();
}
async function flush() {
	for (let i = 0; i < 8; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		if (hooks.dirty || i === 0) render();
	}
}
function all(node = tree) {
	if (Array.isArray(node)) return node.flatMap((n) => all(n));
	if (node == null || typeof node !== "object" || !("props" in node)) return [];
	return [
		node,
		...all(node.props.children ?? null),
		...all(node.props.rows ?? null),
	];
}
function text(node) {
	if (node == null || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(text).join(" ");
	if (typeof node === "object" && node.props) {
		const p = node.props;
		return [
			p.label,
			p.helpText,
			p.placeholder,
			...(p.headings || []),
			text(p.children),
			text(p.rows),
		]
			.filter(Boolean)
			.join(" ");
	}
	return "";
}
const button = (label) =>
	all().find((n) => n.type === Button && text(n.props.children) === label);
const fields = () => all().filter((n) => n.type === TextField);
const json = (data, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});

beforeEach(async () => {
	hooks.slots = [];
	hooks.cursor = 0;
	hooks.effects = [];
	calls = [];
	loadFails = false;
	actionError = "";
	const i18n = await import("./i18n");
	hooks.i18n = i18n.I18nProvider({
		children: null,
		locale: "pt-BR",
	}).props.value;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input, init) => {
			const body = init?.body ? JSON.parse(init.body) : null;
			calls.push({ url: String(input), method: init?.method || "GET", body });
			if (init?.method === "POST") {
				return actionError
					? json({ ok: false, error: actionError }, 400)
					: json({ ok: true, accountName: "Loja Exemplo", enabled: true });
			}
			if (loadFails) return json({ ok: false, error: "load_failed" }, 503);
			return json({
				ok: true,
				settings: {
					connected: true,
					enabled: true,
					listId: "ABC123",
					keyLast4: "1234",
					accountName: "Loja Exemplo",
				},
				leads: [
					{
						id: "1",
						email: "ana@example.com",
						product_title: "Vestido",
						product_url: "https://loja.example.com/vestido",
						klaviyo_status: "synced",
						created_at: "2026-12-30T10:00:00Z",
					},
					{
						id: "2",
						email: "bia@example.com",
						product_title: "Camisa",
						product_url: "javascript:alert(1)",
						klaviyo_status: "error",
						klaviyo_error: "SUPABASE_INTERNAL",
						created_at: "2026-12-29T10:00:00Z",
					},
				],
			});
		}),
	);
});
afterEach(() => vi.unstubAllGlobals());

describe("integração Klaviyo", () => {
	it("mostra a conexão e os e-mails capturados", async () => {
		await flush();
		expect(text(tree)).toContain("terminada em 1234");
		const table = all().find((n) => n.type === DataTable);
		expect(table.props.rows).toHaveLength(2);
		expect(text(table)).toContain("ana@example.com");
		expect(text(table)).toContain("Enviado");
		expect(text(table)).toContain("Falhou");
		expect(all().filter((n) => n.type === Link)).toHaveLength(1);
		expect(fields()[0].props.value).toBe("");
	});

	it("testa e salva a conexão e limpa a chave depois de salvar", async () => {
		await flush();
		fields()[0].props.onChange("pk_new_secret_5678");
		fields()[1].props.onChange("XYZ789");
		await flush();
		button("Testar conexão").props.onClick();
		await flush();
		expect(calls.find((c) => c.method === "POST")).toEqual({
			url: "/api/reengagement/klaviyo/test?store_id=123",
			method: "POST",
			body: { apiKey: "pk_new_secret_5678", listId: "XYZ789", enabled: true },
		});
		expect(text(tree)).toContain("Conexão confirmada");
		button("Salvar").props.onClick();
		await flush();
		expect(calls.filter((c) => c.method === "POST")[1].url).toBe(
			"/api/reengagement/klaviyo?store_id=123",
		);
		expect(fields()[0].props.value).toBe("");
		expect(text(tree)).toContain("Klaviyo salvo e ativado.");
	});

	it("mostra erros em linguagem simples", async () => {
		await flush();
		for (const error of [
			"invalid_key",
			"invalid_list",
			"supabase_service_missing",
		]) {
			actionError = error;
			button("Salvar").props.onClick();
			await flush();
			expect(text(tree)).not.toContain(error);
			expect(text(tree)).not.toMatch(/API|token|webhook|supabase|endpoint/i);
		}
		expect(text(tree)).toContain("Não foi possível concluir.");
	});

	it("permite tentar novamente após falha ao carregar", async () => {
		loadFails = true;
		await flush();
		expect(text(tree)).toContain("Não foi possível carregar");
		expect(button("Salvar")).toBeUndefined();
		loadFails = false;
		button("Tentar novamente").props.onClick();
		await flush();
		expect(text(tree)).toContain("ana@example.com");
	});
});
