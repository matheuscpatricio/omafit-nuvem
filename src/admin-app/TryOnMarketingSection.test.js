import {
	Button,
	Checkbox,
	DataTable,
	Modal,
	Select,
	Tabs,
	TextField,
} from "@shopify/polaris";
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
import { TryOnMarketingSection } from "./TryOnMarketingSection";
const withStoreQuery = (path) =>
	`${path + (path.includes("?") ? "&" : "?")}store_id=123`;
const onNotice = vi.fn();
const onError = vi.fn();
let tree;
let calls;
let failLoad;
let failSend;
const savedSettings = {
	enabled: true,
	whatsappAutoEnabled: false,
	captureEmailEnabled: true,
	captureWhatsappEnabled: true,
	abandonmentWindowMinutes: 15,
	couponCode: "VOLTA10",
	emailSubject: "Assunto salvo para {{produto}}",
	emailMessage: "Mensagem de e-mail salva. {{cupom}}",
	whatsappMessage: "Mensagem de WhatsApp salva para {{produto}}.",
	maxPer7d: 2,
	maxPer30d: 3,
};
const baseItem = {
	id: "a1",
	contactMasked: "an***@example.com",
	productTitle: "Vestido Linho",
	productUrl: "https://loja.example.com/vestido",
	recommendedSize: "M",
	tryonAt: "2026-12-30T12:00:00Z",
	sessionCount: 2,
	status: "abandoned",
	eligible: true,
	canResendWithConfirm: false,
};
const resendItem = {
	...baseItem,
	id: "a2",
	contactMasked: "bi***@example.com",
	lastSentAt: "2026-12-28T12:00:00Z",
	eligible: false,
	canResendWithConfirm: true,
	blockReason: "already_sent",
};
const recoveredItem = {
	...baseItem,
	id: "a3",
	contactMasked: "ca***@example.com",
	status: "recovered",
	eligible: false,
	blockReason: "recovered",
};
function render() {
	hooks.cursor = 0;
	hooks.dirty = false;
	tree = TryOnMarketingSection({
		withStoreQuery,
		onNotice,
		onError,
		shopName: "Loja Exemplo",
	});
	const effects = hooks.effects.splice(0);
	for (const effect of effects) effect();
}
async function flush() {
	for (let i = 0; i < 8; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		if (hooks.dirty || i === 0) render();
	}
}
function all() {
	const result = [];
	const visit = (node) => {
		if (Array.isArray(node)) {
			for (const child of node) visit(child);
			return;
		}
		if (node == null || typeof node !== "object" || !("props" in node)) return;
		result.push(node);
		visit(node.props.children);
		if (node.props.rows) visit(node.props.rows);
	};
	visit(tree);
	return result;
}
function text(node) {
	if (node == null || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(text).join(" ");
	if (typeof node === "object" && node.props) {
		const p = node.props;
		return [
			p.title,
			p.subtitle,
			p.label,
			p.helpText,
			...(p.tabs || []).map((t) => t.content),
			...(p.headings || []),
			...(p.options || []).map((o) => o.label),
			p.primaryAction?.content,
			text(p.children),
			text(p.rows),
		]
			.filter(Boolean)
			.join(" ");
	}
	return "";
}
function field(label) {
	const found = all().find(
		(n) =>
			(n.type === TextField || n.type === Select || n.type === Checkbox) &&
			n.props.label === label,
	);
	if (!found) throw new Error(`Campo não encontrado: ${label}`);
	return found;
}
function buttons(label) {
	return all().filter(
		(n) => n.type === Button && text(n.props.children) === label,
	);
}
async function tab(index) {
	all()
		.find((n) => n.type === Tabs)
		.props.onSelect(index);
	await flush();
}
const modal = () => all().find((n) => n.type === Modal);
const posts = () => calls.filter((c) => c.method === "POST");
beforeEach(async () => {
	hooks.slots = [];
	hooks.cursor = 0;
	hooks.effects = [];
	calls = [];
	failLoad = false;
	failSend = false;
	onNotice.mockClear();
	onError.mockClear();
	const i18n = await import("./i18n");
	const provider = i18n.I18nProvider({ children: null, locale: "pt-BR" });
	hooks.i18n = provider.props.value;
	vi.stubGlobal("window", { open: vi.fn() });
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input, init) => {
			const url = new URL(String(input), "http://localhost");
			const method = init?.method || "GET";
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			calls.push({ url, method, body });
			const json = (value, status = 200) =>
				new Response(JSON.stringify(value), {
					status,
					headers: { "Content-Type": "application/json" },
				});
			if (url.pathname === "/api/whatsapp/connection") {
				return json({
					connected: true,
					wabaId: "waba",
					displayPhone: "+55 11 *****-0000",
					templateStatus: "approved",
					embeddedSignupReady: true,
					metaAppId: "app",
					metaConfigId: "config",
				});
			}
			if (url.pathname === "/api/reengagement") {
				if (failLoad) return json({ error: "supabase_internal_error" }, 500);
				const filter = url.searchParams.get("status");
				const emailItems = [baseItem, resendItem, recoveredItem].filter(
					(item) => filter === "all" || item.status === filter,
				);
				return json({
					ok: true,
					settings: savedSettings,
					emailConfigured: true,
					emailItems,
					whatsappItems: [baseItem, resendItem],
					counts: {
						email: emailItems.length,
						whatsapp: 2,
						sent: 2,
						recovered: 1,
					},
				});
			}
			if (url.pathname === "/api/reengagement/settings")
				return json({ ok: true, settings: body });
			if (url.pathname === "/api/reengagement/send") {
				if (failSend) return json({ error: "supabase_internal_error" }, 500);
				return json({
					ok: true,
					waUrl:
						body.channel === "whatsapp" ? "https://wa.me/5500000000000" : "",
				});
			}
			return json({ error: "unexpected" }, 404);
		}),
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
});
describe("Recuperação de vendas na Nuvemshop", () => {
	it("carrega as mensagens salvas e as preserva ao alterar a captura e salvar", async () => {
		await flush();
		field("Capturar e-mail no provador").props.onChange(false);
		await flush();
		expect(posts()[0].body).toMatchObject({
			...savedSettings,
			captureEmailEnabled: false,
		});
		await tab(2);
		expect(field("Assunto do e-mail").props.value).toBe(
			savedSettings.emailSubject,
		);
		expect(field("Mensagem padrão (E-mail)").props.value).toBe(
			savedSettings.emailMessage,
		);
		expect(field("Mensagem padrão (WhatsApp)").props.value).toBe(
			savedSettings.whatsappMessage,
		);
		expect(field("Cupom (opcional)").props.value).toBe("VOLTA10");
		expect(field("Máx. em 7 dias").props.value).toBe("2");
		expect(field("Máx. em 30 dias").props.value).toBe("3");
		field("Mensagem padrão (E-mail)").props.onChange("Nova mensagem");
		await flush();
		expect(posts()).toHaveLength(1);
		buttons("Salvar configurações")[0].props.onClick();
		await flush();
		expect(posts()[1].body).toMatchObject({
			emailSubject: savedSettings.emailSubject,
			emailMessage: "Nova mensagem",
			whatsappMessage: savedSettings.whatsappMessage,
		});
	});
	it("exige confirmação e envia confirmResend ao reenviar e-mail", async () => {
		await flush();
		buttons("Reenviar")[0].props.onClick();
		await flush();
		expect(posts()).toHaveLength(0);
		expect(modal().props.primaryAction.disabled).toBe(true);
		modal().props.primaryAction.onAction();
		await flush();
		expect(posts()).toHaveLength(0);
		field("Confirmo que desejo reenviar para este contato").props.onChange(
			true,
		);
		await flush();
		expect(modal().props.primaryAction.disabled).toBe(false);
		modal().props.primaryAction.onAction();
		await flush();
		expect(posts()).toHaveLength(1);
		expect(posts()[0].url.pathname).toBe("/api/reengagement/send");
		expect(posts()[0].body).toMatchObject({
			abandonedTryonId: "a2",
			channel: "email",
			couponCode: "VOLTA10",
			confirmResend: true,
		});
	});
	it("abre a prévia do WhatsApp antes de reenviar e mantém o envio manual", async () => {
		await flush();
		await tab(1);
		const manual = buttons("Enviar manualmente");
		expect(manual).toHaveLength(2);
		manual[1].props.onClick();
		await flush();
		expect(posts()).toHaveLength(0);
		expect(field("Mensagem").props.value).toBe(
			"Mensagem de WhatsApp salva para Vestido Linho.",
		);
		field("Confirmo que desejo reenviar para este contato").props.onChange(
			true,
		);
		await flush();
		modal().props.primaryAction.onAction();
		await flush();
		expect(posts()[0].body).toMatchObject({
			channel: "whatsapp",
			deliveryMode: "manual",
			confirmResend: true,
		});
		expect(window.open).toHaveBeenCalledWith(
			"https://wa.me/5500000000000",
			"_blank",
			"noopener,noreferrer",
		);
	});
	it("filtra vendas recuperadas e mostra o motivo do bloqueio", async () => {
		await flush();
		field("Período").props.onChange("all");
		await flush();
		field("Status").props.onChange("recovered");
		await flush();
		const last = calls
			.filter((c) => c.url.pathname === "/api/reengagement")
			.at(-1);
		expect(last?.url.searchParams.get("period")).toBe("all");
		expect(last?.url.searchParams.get("status")).toBe("recovered");
		expect(all().find((n) => n.type === DataTable).props.rows).toHaveLength(1);
		expect(text(tree)).toContain("Compra já concluída");
		expect(buttons("Enviar")[0].props.disabled).toBe(true);
	});
	it("oferece as mesmas janelas e limites e remove campanhas de todas as abas", async () => {
		await flush();
		expect(text(tree)).toContain("Recuperação de vendas");
		for (let i = 0; i < 4; i++) {
			await tab(i);
			const visible = text(tree);
			expect(visible).not.toMatch(
				/campanha|US\$ 0,07|fotos do provador|Try On Marketing/i,
			);
			expect(visible).not.toMatch(
				/\bAPI\b|WABA|wa\.me|supabase|webhook|token|endpoint|ZOHO_/i,
			);
			if (i === 2) {
				expect(
					field("Janela de abandono").props.options.map((o) => o.value),
				).toEqual(["5", "15", "30", "60", "120", "360", "1440"]);
				expect(
					field("Máx. em 7 dias").props.options.map((o) => o.value),
				).toEqual(["1", "2", "3"]);
				expect(
					field("Máx. em 30 dias").props.options.map((o) => o.value),
				).toEqual(["1", "2", "3"]);
			}
		}
		expect(buttons("Conectar WhatsApp Business")).toHaveLength(1);
		expect(
			calls.some((c) => /campaign|segment|metrics/.test(c.url.pathname)),
		).toBe(false);
	});
	it("não permite salvar quando o carregamento falha e mostra erros simples", async () => {
		failLoad = true;
		await flush();
		expect(text(tree)).toContain("Não foi possível carregar");
		await tab(2);
		expect(buttons("Salvar configurações")[0].props.disabled).toBe(true);
		buttons("Salvar configurações")[0].props.onClick();
		await flush();
		expect(posts()).toHaveLength(0);
		failLoad = false;
		buttons("Tentar novamente")[0].props.onClick();
		await flush();
		await tab(0);
		failSend = true;
		buttons("Enviar")[0].props.onClick();
		await flush();
		modal().props.primaryAction.onAction();
		await flush();
		expect(posts()[0].body.confirmResend).toBe(false);
		expect(text(tree)).toContain("Não foi possível concluir o envio.");
		expect(text(tree)).not.toContain("supabase_internal_error");
		expect(JSON.stringify(onError.mock.calls)).not.toContain(
			"supabase_internal_error",
		);
	});
});
