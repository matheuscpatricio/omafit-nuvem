import {
	Badge,
	Banner,
	BlockStack,
	Button,
	Checkbox,
	DataTable,
	Divider,
	InlineStack,
	Link,
	Spinner,
	Text,
	TextField,
} from "@shopify/polaris";
import { useEffect, useRef, useState } from "react";
import { authorizedFetch } from "./adminFetch";
import { useI18n } from "./i18n";

const pt = {
	title: "Conectar Klaviyo",
	connected: "Conectado — {account}",
	disabled: "Klaviyo desativado — {account}",
	keySaved: "Chave salva, terminada em {last4}.",
	apiKey: "Chave secreta do Klaviyo",
	apiKeyHelp:
		"No Klaviyo, abra as configurações da conta e crie uma chave secreta que permita ler e enviar contatos, registrar produtos de interesse e consultar listas.",
	apiKeyPlaceholder: "Cole uma nova chave para substituir a atual",
	newKeyPlaceholder: "Começa com pk_",
	listId: "Código da lista (opcional)",
	listIdHelp:
		"O cliente entra nessa lista com o consentimento dele. Sem uma lista, o Klaviyo recebe o contato, mas pode não enviar e-mails de divulgação.",
	noListWarning:
		"Sem o código da lista, o cliente pode não ficar inscrito para receber e-mails.",
	enabled: "Ativar o Klaviyo nesta loja",
	save: "Salvar",
	test: "Testar conexão",
	open: "Abrir Klaviyo",
	saved: "Klaviyo salvo e ativado.",
	savedDisabled: "Klaviyo desativado.",
	testOk: "Conexão confirmada com {account}.",
	leadsTitle: "E-mails capturados",
	leadsEmpty: "Nenhum e-mail capturado ainda.",
	leadsLimit: "Mostrando os 50 mais recentes.",
	email: "E-mail",
	product: "Produto",
	when: "Quando",
	status: "Situação",
	synced: "Enviado",
	error: "Falhou",
	stored: "Salvo",
	loading: "Carregando...",
	loadError:
		"Não foi possível carregar o Klaviyo e os e-mails capturados. Tente novamente.",
	retry: "Tentar novamente",
	missing_key: "Informe a chave secreta do Klaviyo.",
	invalid_key:
		"O Klaviyo recusou a chave. Confira se ela está correta e se permite enviar contatos.",
	invalid_list:
		"Não encontramos essa lista no Klaviyo. Confira o código da lista.",
	save_failed: "Não foi possível salvar no Klaviyo. Tente novamente.",
	klaviyo_rejected: "O Klaviyo não aceitou o contato.",
	klaviyo_unreachable:
		"Não foi possível conectar ao Klaviyo. Tente novamente em alguns instantes.",
	generic: "Não foi possível concluir. Tente novamente.",
};

type Copy = typeof pt;

const en: Copy = {
	title: "Connect Klaviyo",
	connected: "Connected — {account}",
	disabled: "Klaviyo disabled — {account}",
	keySaved: "Saved key ends in {last4}.",
	apiKey: "Klaviyo secret key",
	apiKeyHelp:
		"In Klaviyo, open your account settings and create a secret key that can read and send contacts, record products of interest, and view lists.",
	apiKeyPlaceholder: "Paste a new key to replace the current one",
	newKeyPlaceholder: "Starts with pk_",
	listId: "List code (optional)",
	listIdHelp:
		"The customer joins this list with their consent. Without a list, Klaviyo receives the contact but may not send marketing emails.",
	noListWarning:
		"Without a list code, the customer may not be subscribed to receive emails.",
	enabled: "Enable Klaviyo for this store",
	save: "Save",
	test: "Test connection",
	open: "Open Klaviyo",
	saved: "Klaviyo saved and enabled.",
	savedDisabled: "Klaviyo disabled.",
	testOk: "Connection confirmed with {account}.",
	leadsTitle: "Captured emails",
	leadsEmpty: "No emails captured yet.",
	leadsLimit: "Showing the 50 most recent.",
	email: "Email",
	product: "Product",
	when: "When",
	status: "Status",
	synced: "Sent",
	error: "Failed",
	stored: "Saved",
	loading: "Loading...",
	loadError:
		"Could not load Klaviyo and the captured emails. Please try again.",
	retry: "Try again",
	missing_key: "Enter your Klaviyo secret key.",
	invalid_key:
		"Klaviyo rejected this key. Check that it is correct and allowed to send contacts.",
	invalid_list: "We couldn't find that list in Klaviyo. Check the list code.",
	save_failed: "Could not save Klaviyo. Please try again.",
	klaviyo_rejected: "Klaviyo did not accept the contact.",
	klaviyo_unreachable:
		"Could not connect to Klaviyo. Please try again shortly.",
	generic: "Could not complete this action. Please try again.",
};

const es: Copy = {
	title: "Conectar Klaviyo",
	connected: "Conectado — {account}",
	disabled: "Klaviyo desactivado — {account}",
	keySaved: "Clave guardada, termina en {last4}.",
	apiKey: "Clave secreta de Klaviyo",
	apiKeyHelp:
		"En Klaviyo, abre la configuración de tu cuenta y crea una clave secreta que permita leer y enviar contactos, registrar productos de interés y consultar listas.",
	apiKeyPlaceholder: "Pega una nueva clave para reemplazar la actual",
	newKeyPlaceholder: "Empieza con pk_",
	listId: "Código de la lista (opcional)",
	listIdHelp:
		"El cliente entra en esta lista con su consentimiento. Sin una lista, Klaviyo recibe el contacto, pero puede no enviar correos de promoción.",
	noListWarning:
		"Sin el código de la lista, el cliente puede no quedar suscrito para recibir correos.",
	enabled: "Activar Klaviyo en esta tienda",
	save: "Guardar",
	test: "Probar conexión",
	open: "Abrir Klaviyo",
	saved: "Klaviyo guardado y activado.",
	savedDisabled: "Klaviyo desactivado.",
	testOk: "Conexión confirmada con {account}.",
	leadsTitle: "Correos capturados",
	leadsEmpty: "Todavía no hay correos capturados.",
	leadsLimit: "Mostrando los 50 más recientes.",
	email: "Correo",
	product: "Producto",
	when: "Cuándo",
	status: "Estado",
	synced: "Enviado",
	error: "Falló",
	stored: "Guardado",
	loading: "Cargando...",
	loadError:
		"No se pudo cargar Klaviyo y los correos capturados. Inténtalo de nuevo.",
	retry: "Intentar de nuevo",
	missing_key: "Indica la clave secreta de Klaviyo.",
	invalid_key:
		"Klaviyo rechazó la clave. Revisa que sea correcta y que permita enviar contactos.",
	invalid_list:
		"No encontramos esa lista en Klaviyo. Revisa el código de la lista.",
	save_failed: "No se pudo guardar Klaviyo. Inténtalo de nuevo.",
	klaviyo_rejected: "Klaviyo no aceptó el contacto.",
	klaviyo_unreachable:
		"No se pudo conectar con Klaviyo. Inténtalo de nuevo en unos instantes.",
	generic: "No se pudo completar la acción. Inténtalo de nuevo.",
};

const copies = { "pt-BR": pt, en, es };

type Settings = {
	connected: boolean;
	enabled: boolean;
	listId: string;
	keyLast4: string;
	accountName: string;
};
type Lead = {
	id: string;
	email: string;
	product_title?: string | null;
	product_handle?: string | null;
	product_url?: string | null;
	klaviyo_status?: string | null;
	created_at?: string | null;
};
type State = {
	settings: Settings;
	leads: Lead[];
	leadsLimited?: boolean;
};
type Result = {
	ok?: boolean;
	error?: string;
	accountName?: string;
	enabled?: boolean;
};

async function request<T>(url: string, options?: RequestInit): Promise<T> {
	const response = await authorizedFetch(url, options);
	const payload = await response.json().catch(() => ({}));
	if (!response.ok || payload?.ok === false) {
		throw new Error(
			typeof payload?.error === "string" ? payload.error : "generic",
		);
	}
	return payload as T;
}

function fill(template: string, vars: Record<string, string>) {
	return template.replace(
		/\{(\w+)\}/g,
		(match, key: string) => vars[key] ?? match,
	);
}

export function KlaviyoIntegration({
	withStoreQuery,
}: {
	withStoreQuery: (path: string) => string;
}) {
	const { locale } = useI18n();
	const c = copies[locale] || pt;
	const url = withStoreQuery("/api/reengagement/klaviyo");
	const testUrl = withStoreQuery("/api/reengagement/klaviyo/test");
	const [state, setState] = useState<State | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadFailed, setLoadFailed] = useState(false);
	const [apiKey, setApiKey] = useState("");
	const [listId, setListId] = useState("");
	const [enabled, setEnabled] = useState(true);
	const [busy, setBusy] = useState<"save" | "test" | null>(null);
	const [notice, setNotice] = useState<{
		tone: "success" | "critical" | "warning";
		text: string;
	} | null>(null);
	const lock = useRef(false);
	const generation = useRef(0);

	const errorText = (error: unknown) => {
		const code = error instanceof Error ? error.message : "";
		switch (code) {
			case "missing_key":
			case "invalid_key":
			case "invalid_list":
			case "save_failed":
			case "klaviyo_rejected":
			case "klaviyo_unreachable":
				return c[code];
			default:
				return c.generic;
		}
	};

	async function load() {
		const current = ++generation.current;
		setLoading(true);
		setLoadFailed(false);
		try {
			const result = await request<State>(url);
			if (current !== generation.current) return;
			if (!result?.settings || !Array.isArray(result.leads)) {
				throw new Error("generic");
			}
			setState(result);
			setListId(result.settings.listId || "");
			setEnabled(result.settings.enabled);
		} catch {
			if (current !== generation.current) return;
			setLoadFailed(true);
		} finally {
			if (current === generation.current) setLoading(false);
		}
	}

	// Recarrega somente quando a loja ou uma nova tentativa muda.
	const [attempt, setAttempt] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: url and attempt identify the request
	useEffect(() => {
		setState(null);
		setApiKey("");
		setListId("");
		setEnabled(true);
		setNotice(null);
		void load();
		return () => {
			generation.current++;
		};
	}, [url, attempt]);

	async function submit(action: "save" | "test") {
		if (lock.current || !state || loading || loadFailed) return;
		lock.current = true;
		const current = generation.current;
		setBusy(action);
		setNotice(null);
		try {
			const result = await request<Result>(action === "save" ? url : testUrl, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ apiKey, listId, enabled }),
			});
			if (current !== generation.current) return;
			const account = result.accountName || "Klaviyo";
			if (action === "test") {
				setNotice({
					tone: "success",
					text: fill(c.testOk, { account }),
				});
				return;
			}
			setApiKey("");
			try {
				const refreshed = await request<State>(url);
				if (current !== generation.current) return;
				setState(refreshed);
				setListId(refreshed.settings.listId || "");
				setEnabled(refreshed.settings.enabled);
				setNotice({
					tone: "success",
					text: result.enabled ? c.saved : c.savedDisabled,
				});
			} catch {
				if (current !== generation.current) return;
				setLoadFailed(true);
			}
		} catch (error) {
			if (current === generation.current) {
				setNotice({ tone: "critical", text: errorText(error) });
			}
		} finally {
			lock.current = false;
			setBusy(null);
		}
	}

	const settings = state?.settings;
	const rows = (state?.leads || []).map((lead) => {
		const date = lead.created_at ? new Date(lead.created_at) : null;
		const when =
			date && !Number.isNaN(date.getTime()) ? date.toLocaleString(locale) : "—";
		const title = lead.product_title || lead.product_handle || "—";
		const product =
			lead.product_url && /^https?:\/\//i.test(lead.product_url) ? (
				<Link key={`${lead.id}-product`} url={lead.product_url} target="_blank">
					{title}
				</Link>
			) : (
				title
			);
		const status =
			lead.klaviyo_status === "synced" ? (
				<Badge key={`${lead.id}-status`} tone="success">
					{c.synced}
				</Badge>
			) : lead.klaviyo_status === "error" ? (
				<Badge key={`${lead.id}-status`} tone="critical">
					{c.error}
				</Badge>
			) : (
				<Badge key={`${lead.id}-status`}>{c.stored}</Badge>
			);
		return [lead.email, product, when, status];
	});

	return (
		<BlockStack gap="500">
			<Divider />
			<BlockStack gap="300">
				<Text as="h2" variant="headingMd">
					{c.title}
				</Text>
				{loading ? (
					<InlineStack gap="200" blockAlign="center">
						<Spinner size="small" accessibilityLabel={c.loading} />
						<Text as="span">{c.loading}</Text>
					</InlineStack>
				) : loadFailed ? (
					<Banner tone="critical">
						<BlockStack gap="200">
							<Text as="p">{c.loadError}</Text>
							<div>
								<Button onClick={() => setAttempt((value) => value + 1)}>
									{c.retry}
								</Button>
							</div>
						</BlockStack>
					</Banner>
				) : settings ? (
					<>
						{settings.connected ? (
							<Banner tone={settings.enabled ? "success" : "info"}>
								{fill(settings.enabled ? c.connected : c.disabled, {
									account: settings.accountName || "Klaviyo",
								})}
								{settings.keyLast4
									? ` ${fill(c.keySaved, { last4: settings.keyLast4 })}`
									: ""}
							</Banner>
						) : null}
						{notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
						{enabled && !listId.trim() ? (
							<Banner tone="warning">{c.noListWarning}</Banner>
						) : null}
						<TextField
							label={c.apiKey}
							helpText={c.apiKeyHelp}
							type="password"
							autoComplete="off"
							value={apiKey}
							disabled={busy !== null}
							placeholder={
								settings.connected ? c.apiKeyPlaceholder : c.newKeyPlaceholder
							}
							onChange={setApiKey}
						/>
						<TextField
							label={c.listId}
							helpText={c.listIdHelp}
							autoComplete="off"
							value={listId}
							disabled={busy !== null}
							onChange={setListId}
						/>
						<Checkbox
							label={c.enabled}
							checked={enabled}
							disabled={busy !== null}
							onChange={setEnabled}
						/>
						<InlineStack gap="200">
							<Button
								variant="primary"
								loading={busy === "save"}
								disabled={busy !== null}
								onClick={() => void submit("save")}
							>
								{c.save}
							</Button>
							<Button
								loading={busy === "test"}
								disabled={busy !== null}
								onClick={() => void submit("test")}
							>
								{c.test}
							</Button>
							<Button
								url="https://www.klaviyo.com/settings/account/api-keys"
								target="_blank"
							>
								{c.open}
							</Button>
						</InlineStack>
					</>
				) : null}
			</BlockStack>
			{!loading && !loadFailed && state ? (
				<>
					<Divider />
					<BlockStack gap="300">
						<Text as="h2" variant="headingMd">
							{c.leadsTitle}
						</Text>
						{rows.length ? (
							<DataTable
								columnContentTypes={["text", "text", "text", "text"]}
								headings={[c.email, c.product, c.when, c.status]}
								rows={rows}
							/>
						) : (
							<Text as="p" tone="subdued">
								{c.leadsEmpty}
							</Text>
						)}
						{state.leadsLimited ? (
							<Text as="p" tone="subdued">
								{c.leadsLimit}
							</Text>
						) : null}
					</BlockStack>
				</>
			) : null}
		</BlockStack>
	);
}
