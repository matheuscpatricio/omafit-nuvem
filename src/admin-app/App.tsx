import {
	ACTION_NAVIGATE_SYNC,
	getSessionToken,
	navigateHeader,
	syncPathname,
	type NexoClient,
} from "../lib/nexo";
import { authorizedFetch, setAdminSessionTokenProvider } from "./adminFetch";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode, Component } from "react";
import { I18nProvider, useI18n } from "./i18n";
import {
	AppProvider as PolarisAppProvider,
	Badge,
	Banner,
	BlockStack,
	Button,
	ButtonGroup,
	Card,
	Divider,
	InlineGrid,
	InlineStack,
	Layout,
	Page,
	ProgressBar,
	Spinner,
	Text,
} from "@shopify/polaris";
import "@shopify/polaris/build/esm/styles.css";
import enTranslations from "@shopify/polaris/locales/en.json";
import esTranslations from "@shopify/polaris/locales/es.json";
import ptBRTranslations from "@shopify/polaris/locales/pt-BR.json";
import { OmafitBrandBanner } from "./OmafitBrandBanner";
import { SizeChartsSection } from "./SizeChartsSection";
import { TryOnMarketingSection } from "./TryOnMarketingSection";
import { AnalyticsSection } from "./AnalyticsSection";
import { WidgetSection } from "./WidgetSection";
import { navigateOutOfAdminIframe } from "./adminUi";
import "./omafit-brand.css";
import type {
	OmafitAdminContext,
	OmafitAnalyticsSummary,
	OmafitCollection,
	OmafitWidgetConfig,
} from "../shared/models";

type SectionId = "dashboard" | "billing" | "widget" | "size-charts" | "analytics" | "try-on-marketing";

type WebhookSyncReport = {
	skipped?: boolean;
	reason?: string;
	hasOrdersScope?: boolean;
	oauthScope?: string;
	results?: Array<{
		event: string;
		status: string;
		error?: string;
		existingUrl?: string;
		httpStatus?: number;
	}>;
};

type StoreSyncResponse = {
	ok: boolean;
	webhookSync?: WebhookSyncReport;
	session?: {
		webhooksSyncedAt?: string | null;
		lastSyncAt?: string | null;
	};
};

type StoreBootstrap = {
	id: string;
	name: string;
	url: string;
	language: string;
	currency: string;
	country?: string;
};

type AdminAppProps = {
	nexo: NexoClient;
	store: StoreBootstrap;
};

function getInitialSection(): SectionId {
	if (typeof window === "undefined") return "dashboard";
	const params = new URLSearchParams(window.location.search);
	const section = params.get("section");
	if (section === "billing") return "billing";
	if (section === "widget") return "widget";
	if (section === "size-charts") return "size-charts";
	if (section === "analytics") return "analytics";
	if (section === "try-on-marketing") return "try-on-marketing";
	return "dashboard";
}

function formatMoney(value: number, currency: string) {
	try {
		return new Intl.NumberFormat("pt-BR", {
			style: "currency",
			currency: currency || "BRL",
			maximumFractionDigits: 2,
		}).format(value || 0);
	} catch (_error) {
		return `${currency || "BRL"} ${Number(value || 0).toFixed(2)}`;
	}
}

function getPlanDisplayName(
	plans: { id: string; name: string }[] | undefined,
	planId: string | null | undefined,
) {
	if (!planId) return "—";
	return plans?.find((plan) => plan.id === planId)?.name || planId;
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
	const response = await authorizedFetch(url, options);
	const text = await response.text();
	const payload = text ? JSON.parse(text) : {};
	if (!response.ok) {
		if (String(url).includes("/api/billing/plan")) {
			// #region agent log
			console.error("[Omafit Debug] H9 billing_plan_response_error", payload);
			console.error(
				"[Omafit Debug] H9 billing_plan_response_error_json",
				JSON.stringify(payload),
			);
			// #endregion
		}
		const error = new Error(payload.error || payload.message || "Request failed") as Error & {
			payload?: unknown;
		};
		error.payload = payload;
		throw error;
	}
	return payload as T;
}

function defaultWidgetConfig(locale: string): OmafitWidgetConfig {
	return {
		link_text: "Ver meu tamanho ideal",
		store_logo: "",
		primary_color: "#810707",
		widget_enabled: true,
		excluded_collections: [],
		admin_locale: locale || "pt-BR",
		embed_position: "below_buy_buttons",
		cta_type: "link",
		cta_button_border_radius: 40,
		tryon_layout: "default",
		tryon_layout_background_image: "",
		font_mode: "store",
	};
}

function AppContent({ nexo, store }: AdminAppProps) {
	const { t } = useI18n();
	setAdminSessionTokenProvider(() => getSessionToken(nexo));
	const [section, setSection] = useState<SectionId>(getInitialSection);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [context, setContext] = useState<OmafitAdminContext | null>(null);
	const [widgetConfig, setWidgetConfig] = useState<OmafitWidgetConfig>(
		defaultWidgetConfig(store.language),
	);
	const [collections, setCollections] = useState<OmafitCollection[]>([]);
	const [analytics, setAnalytics] = useState<OmafitAnalyticsSummary | null>(null);
	const [days, setDays] = useState("90");
	const [busyAction, setBusyAction] = useState<string | null>(null);
	const [heroUploading, setHeroUploading] = useState(false);

	const storeQuery = useMemo(() => {
		const params = new URLSearchParams();
		const storeId = context?.store.id || store.id;
		const storeUrl = context?.store.url || store.url;
		if (storeId) params.set("store_id", String(storeId));
		if (storeUrl) params.set("store_url", storeUrl);
		return params.toString();
	}, [context?.store.id, context?.store.url, store.id, store.url]);

	const withStoreQuery = useCallback(
		(path: string) => `${path}${path.includes("?") ? "&" : "?"}${storeQuery}`,
		[storeQuery],
	);

	const updateUrlSection = useCallback(
		(nextSection: SectionId) => {
			if (typeof window === "undefined") return;
			const url = new URL(window.location.href);
			url.searchParams.set("section", nextSection);
			window.history.replaceState({}, "", url.toString());
			syncPathname(nexo, `/${nextSection}`);
			navigateHeader(nexo, {
				text: `Omafit · ${t(
					`nav.${
						nextSection === "size-charts"
							? "sizeCharts"
							: nextSection === "try-on-marketing"
								? "tryOnMarketing"
								: nextSection
					}`,
				)}`,
			});
		},
		[nexo, t],
	);

	const loadContext = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const data = await fetchJson<OmafitAdminContext>(withStoreQuery("/api/admin/context"));
			setContext(data);
		} catch (requestError) {
			setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
		} finally {
			setLoading(false);
		}
	}, [t, withStoreQuery]);

	const loadCollections = useCallback(async () => {
		try {
			const data = await fetchJson<{ collections: OmafitCollection[] }>(
				withStoreQuery("/api/collections"),
			);
			setCollections(data.collections || []);
		} catch (_error) {
			setCollections([]);
		}
	}, [withStoreQuery]);

	const loadWidgetConfig = useCallback(async () => {
		try {
			const data = await fetchJson<{ config: OmafitWidgetConfig }>(
				withStoreQuery("/api/widget-config"),
			);
			setWidgetConfig(
				data.config || defaultWidgetConfig(context?.store.language || store.language),
			);
		} catch (_error) {
			setWidgetConfig(defaultWidgetConfig(context?.store.language || store.language));
		}
	}, [context?.store.language, store.language, withStoreQuery]);

	const loadAnalytics = useCallback(async () => {
		setBusyAction("analytics");
		try {
			const data = await fetchJson<OmafitAnalyticsSummary>(
				withStoreQuery(`/api/analytics/summary?days=${encodeURIComponent(days)}`),
			);
			setAnalytics(data);
		} catch (requestError) {
			setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
		} finally {
			setBusyAction(null);
		}
	}, [days, t, withStoreQuery]);

	useEffect(() => {
		loadContext();
		loadCollections();
		loadWidgetConfig();
	}, [loadCollections, loadContext, loadWidgetConfig]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const params = new URLSearchParams(window.location.search);
		const billingResult = params.get("billing");
		if (!billingResult) return;
		if (billingResult === "success") {
			setNotice(t("billing.checkoutSuccess"));
		} else if (billingResult === "cancel") {
			setNotice(t("billing.checkoutCancel"));
		}
		params.delete("billing");
		const next = `${window.location.pathname}?${params.toString()}`.replace(/\?$/, "");
		window.history.replaceState({}, "", next);
		void loadContext();
	}, [loadContext, t]);

	useEffect(() => {
		updateUrlSection(section);
	}, [section, updateUrlSection]);

	useEffect(() => {
		const unsubscribe = nexo.suscribe(ACTION_NAVIGATE_SYNC, (payload: { path?: string }) => {
			const path = String(payload?.path || "");
			if (path.includes("try-on-marketing") || path.includes("marketing")) setSection("try-on-marketing");
			else if (path.includes("analytics")) setSection("analytics");
			else if (path.includes("size")) setSection("size-charts");
			else if (path.includes("widget")) setSection("widget");
			else if (path.includes("billing")) setSection("billing");
			else setSection("dashboard");
		});
		return () => unsubscribe?.();
	}, [nexo]);

	useEffect(() => {
		if (section === "analytics") {
			loadAnalytics();
		}
	}, [context?.store.id, context?.store.url, days, loadAnalytics, section]);

	const saveWidget = useCallback(async () => {
		setBusyAction("widget");
		setError(null);
		try {
			await fetchJson(withStoreQuery("/api/widget-config"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(widgetConfig),
			});
			setNotice(t("widget.saved"));
		} catch (requestError) {
			setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
		} finally {
			setBusyAction(null);
		}
	}, [t, widgetConfig, withStoreQuery]);

	const uploadLogo = useCallback(
		async (file: File) => {
			setBusyAction("logo-upload");
			setError(null);
			try {
				const formData = new FormData();
				formData.append("file", file);
				const response = await authorizedFetch(withStoreQuery("/api/widget/logo-upload"), {
					method: "POST",
					body: formData,
				});
				const payload = await response.json().catch(() => ({}));
				if (!response.ok || !payload?.url) {
					throw new Error(payload?.error || "Nao foi possivel enviar o logo.");
				}
				const nextConfig = {
					...widgetConfig,
					store_logo: String(payload.url),
				};
				setWidgetConfig((current) => ({
					...current,
					store_logo: String(payload.url),
				}));
				const saved = await fetchJson<{ config?: OmafitWidgetConfig }>(
					withStoreQuery("/api/widget-config"),
					{
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(nextConfig),
					},
				);
				if (saved?.config) {
					setWidgetConfig(saved.config);
				}
				setNotice("Logo enviado e salvo com sucesso.");
			} catch (requestError) {
				setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
			} finally {
				setBusyAction(null);
			}
		},
		[t, widgetConfig, withStoreQuery],
	);

	const uploadHeroBackground = useCallback(
		async (file: File) => {
			setHeroUploading(true);
			setError(null);
			try {
				const formData = new FormData();
				formData.append("file", file);
				const response = await authorizedFetch(withStoreQuery("/api/widget/hero-background-upload"), {
					method: "POST",
					body: formData,
				});
				const payload = await response.json().catch(() => ({}));
				if (!response.ok || !payload?.url) {
					throw new Error(payload?.error || t("widget.errorUploadHeroBackground"));
				}
				const nextConfig = {
					...widgetConfig,
					tryon_layout_background_image: String(payload.url),
					tryon_layout: "hero" as const,
				};
				setWidgetConfig(nextConfig);
				await fetchJson(withStoreQuery("/api/widget-config"), {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(nextConfig),
				});
				setNotice(t("widget.configSaved"));
			} catch (requestError) {
				setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
			} finally {
				setHeroUploading(false);
			}
		},
		[t, widgetConfig, withStoreQuery],
	);

	const [syncReport, setSyncReport] = useState<WebhookSyncReport | null>(null);

	const syncStore = useCallback(async () => {
		setBusyAction("sync");
		setError(null);
		try {
			const response = await fetchJson<StoreSyncResponse>(withStoreQuery("/api/admin/sync"), {
				method: "POST",
			});
			setSyncReport(response.webhookSync || null);
			await loadContext();
			setNotice(t("dashboard.syncSuccess"));
		} catch (requestError) {
			setSyncReport(null);
			setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
		} finally {
			setBusyAction(null);
		}
	}, [loadContext, t, withStoreQuery]);

	const activatePlan = useCallback(
		async (planId: string, billingInterval: BillingInterval = "monthly") => {
			setBusyAction(`plan:${planId}`);
			setError(null);
			try {
				const response = await fetchJson<{
					ok: boolean;
					checkoutRequired?: boolean;
					checkoutUrl?: string;
					record?: unknown;
					debug?: unknown;
				}>(withStoreQuery("/api/billing/plan"), {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ planId, billingInterval, interval: billingInterval }),
				});
				if (response.checkoutRequired && response.checkoutUrl) {
					setNotice(t("billing.checkoutRedirect"));
					navigateOutOfAdminIframe(response.checkoutUrl);
					return;
				}
				await loadContext();
				setNotice(t("feedback.saved"));
			} catch (requestError) {
				setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
			} finally {
				setBusyAction(null);
			}
		},
		[loadContext, t, withStoreQuery],
	);

	const openBillingPortal = useCallback(async () => {
		setBusyAction("billing-portal");
		setError(null);
		try {
			const response = await fetchJson<{ ok: boolean; portalUrl?: string }>(
				withStoreQuery("/api/billing/portal"),
				{ method: "POST" },
			);
			if (response.portalUrl) {
				navigateOutOfAdminIframe(response.portalUrl);
				return;
			}
			setError(t("feedback.error"));
		} catch (requestError) {
			setError(requestError instanceof Error ? requestError.message : t("feedback.error"));
		} finally {
			setBusyAction(null);
		}
	}, [t, withStoreQuery]);

	const polarisCopy = useMemo(() => {
		const normalized = String(context?.store.language || store.language || "pt").toLowerCase();
		if (normalized.startsWith("en")) {
			return {
				title: "Omafit Dashboard",
				subtitle: "Welcome to Omafit virtual try-on",
				helpBefore: "If you have questions about how to implement Omafit in your store, ",
				helpLink: "click here",
				loadingData: "Loading data...",
				accountInfo: "Account information",
				store: "Store",
				currentPlan: "Current plan",
				billingStatus: "Billing status",
				noPlan: "No plan",
				active: "Active",
				inactive: "Inactive",
				pending: "Pending",
				cancelled: "Cancelled",
				none: "None",
				monthlyUsage: "Monthly usage",
				imagesGenerated: "Try-on sessions generated",
				remaining: "Remaining",
				noPlanActive: "No active plan",
				noPlanMessage: "You don't have an active plan yet. Choose a plan to start using Omafit.",
				quickActions: "Quick actions",
				managePlan: "Manage plan",
				choosePlan: "Choose plan",
				configureWidget: "Configure widget",
				configureSizeCharts: "Configure size charts",
				viewAnalytics: "View Analytics",
				bestPracticesTitle: "Tips to get the best from Omafit",
				bestPracticesSubtitle: "Best practices to improve size recommendations, try-on quality, and conversion.",
				bestPractices: [
					"• Use front-facing product photos with good lighting, high resolution, and clean background.",
					"• Keep product variants (color, size, and availability) well defined and up to date.",
					"• Organize collections with clear, consistent handles to improve rules and size chart mapping.",
					"• Configure size charts by collection and gender using real measurements from your products.",
					"• Avoid duplicate titles and incomplete descriptions; standardized catalog data improves UX and analytics.",
				],
				aboutOmafit: "About Omafit",
				aboutDescription:
					"Omafit is an AI-powered virtual try-on that lets your customers try your clothes virtually, increasing purchase confidence and reducing returns.",
				learnMore: "Learn more",
				support: "Support",
				billingBack: "Dashboard",
				billingUsageTitle: "Current plan usage",
				billingAvailablePlans: "Available plans",
				billingAvailablePlansSub: "Choose the plan that best fits your store volume.",
			};
		}
		if (normalized.startsWith("es")) {
			return {
				title: "Panel Omafit",
				subtitle: "Bienvenido al probador virtual Omafit",
				helpBefore: "Si tienes dudas sobre cómo implementar Omafit en tu tienda, ",
				helpLink: "haz clic aquí",
				loadingData: "Cargando datos...",
				accountInfo: "Datos de la cuenta",
				store: "Tienda",
				currentPlan: "Plan actual",
				billingStatus: "Estado de facturación",
				noPlan: "Sin plan",
				active: "Activo",
				inactive: "Inactivo",
				pending: "Pendiente",
				cancelled: "Cancelado",
				none: "Ninguno",
				monthlyUsage: "Uso mensual",
				imagesGenerated: "Sesiones de try-on generadas",
				remaining: "Restantes",
				noPlanActive: "Ningún plan activo",
				noPlanMessage: "Aún no tienes un plan activo. Elige un plan para usar Omafit.",
				quickActions: "Acciones rápidas",
				managePlan: "Gestionar plan",
				choosePlan: "Elegir plan",
				configureWidget: "Configurar widget",
				configureSizeCharts: "Configurar guías de tallas",
				viewAnalytics: "Ver analíticas",
				bestPracticesTitle: "Consejos para obtener lo mejor de Omafit",
				bestPracticesSubtitle:
					"Buenas prácticas para mejorar la recomendación de talla, la calidad del try-on y la conversión.",
				bestPractices: [
					"• Usa fotos frontales del producto, con buena iluminación, alta resolución y fondo limpio.",
					"• Mantén las variantes del producto (color, talla y disponibilidad) bien definidas y actualizadas.",
					"• Organiza las colecciones con handles claros y consistentes para mejorar reglas y mapeo de tablas de tallas.",
					"• Configura tablas de tallas por colección y género usando medidas reales de tus productos.",
					"• Evita títulos duplicados y descripciones incompletas; un catálogo estandarizado mejora la UX y las analíticas.",
				],
				aboutOmafit: "Sobre Omafit",
				aboutDescription:
					"Omafit es un probador virtual con IA que permite a tus clientes probarse la ropa virtualmente, aumentando la confianza de compra y reduciendo devoluciones.",
				learnMore: "Saber más",
				support: "Soporte",
				billingBack: "Inicio",
				billingUsageTitle: "Uso del plan actual",
				billingAvailablePlans: "Planes disponibles",
				billingAvailablePlansSub: "Elige el plan que mejor se adapte al volumen de tu tienda.",
			};
		}
		return {
			title: "Dashboard Omafit",
			subtitle: "Bem-vindo ao provador virtual Omafit",
			helpBefore: "Caso tenha dúvidas de como implementar o Omafit na sua loja, ",
			helpLink: "clique aqui",
			loadingData: "Carregando dados...",
			accountInfo: "Informações da Conta",
			store: "Loja",
			currentPlan: "Plano Atual",
			billingStatus: "Status do Plano",
			noPlan: "Sem Plano",
			active: "Ativo",
			inactive: "Inativo",
			pending: "Pendente",
			cancelled: "Cancelado",
			none: "Nenhum",
			monthlyUsage: "Uso do Mês",
			imagesGenerated: "Sessões de try-on geradas",
			remaining: "Restantes",
			noPlanActive: "Nenhum plano ativo",
			noPlanMessage: "Você ainda não possui um plano ativo. Escolha um plano para começar a usar o Omafit.",
			quickActions: "Ações Rápidas",
			managePlan: "Gerenciar Plano",
			choosePlan: "Escolher Plano",
			configureWidget: "Configurar Widget",
			configureSizeCharts: "Configurar Tabelas de Medidas",
			viewAnalytics: "Ver Dados",
			bestPracticesTitle: "Dicas para melhores resultados com o Omafit",
			bestPracticesSubtitle:
				"Boas práticas para melhorar recomendação de tamanho, qualidade do try-on e conversão.",
			bestPractices: [
				"• Use fotos frontais do produto, bem iluminadas, com boa resolução e fundo limpo.",
				"• Mantenha variantes de produto (cor, tamanho e disponibilidade) bem definidas e atualizadas.",
				"• Organize coleções com handles claros e consistentes para facilitar regras e tabelas de medidas.",
				"• Configure tabelas de medidas por coleção e gênero, com referências reais da sua modelagem.",
				"• Evite títulos duplicados e descrições incompletas; padronização melhora experiência e análise.",
			],
			aboutOmafit: "Sobre o Omafit",
			aboutDescription:
				"O Omafit é um provador virtual alimentado por IA que permite que seus clientes experimentem suas roupas virtualmente, aumentando a confiança na compra e reduzindo devoluções.",
			learnMore: "Saiba Mais",
			support: "Suporte",
			billingBack: "Início",
			billingUsageTitle: "Uso do plano atual",
			billingAvailablePlans: "Planos disponíveis",
			billingAvailablePlansSub: "Escolha o plano ideal para o volume da sua loja.",
		};
	}, [context?.store.language, store.language]);

	if (loading) {
		return (
			<div className="omafit-polaris-shell">
				<Page title={polarisCopy.title}>
					<Layout>
						<Layout.Section>
							<Card>
								<BlockStack gap="400" inlineAlign="center">
									<Spinner size="large" />
									<Text as="p" variant="bodyMd">
										{polarisCopy.loadingData}
									</Text>
								</BlockStack>
							</Card>
						</Layout.Section>
					</Layout>
				</Page>
			</div>
		);
	}

	const whatsappMarketingEnabled = context?.billing.whatsapp_marketing_enabled === true;
	const hasWebhookError = Boolean(
		syncReport?.results?.some((item) => item.status === "error") ||
			(syncReport?.skipped && syncReport.reason),
	);

	return (
		<div className="omafit-polaris-shell">
			<div className="omafit-polaris-shell__header">
				<OmafitBrandBanner variant={section === "dashboard" ? "hero" : "compact"} />

				<nav className="omafit-polaris-nav" aria-label="Navegação Omafit">
					{(
						[
							["dashboard", t("nav.dashboard")],
							["billing", t("nav.billing")],
							["widget", t("nav.widget")],
							["size-charts", t("nav.sizeCharts")],
							["analytics", t("nav.analytics")],
							...(whatsappMarketingEnabled
								? ([["try-on-marketing", t("nav.tryOnMarketing")]] as Array<[SectionId, string]>)
								: []),
						] as Array<[SectionId, string]>
					).map(([id, label]) => (
						<button
							key={id}
							type="button"
							className={`omafit-polaris-nav__item${section === id ? " omafit-polaris-nav__item--active" : ""}`}
							onClick={() => setSection(id)}
						>
							{label}
						</button>
					))}
				</nav>

				{notice || error ? (
					<div style={{ marginTop: 12 }}>
						<BlockStack gap="200">
							{notice ? (
								<Banner tone="success" onDismiss={() => setNotice(null)}>
									<p>{notice}</p>
								</Banner>
							) : null}
							{error ? (
								<Banner tone="critical" onDismiss={() => setError(null)}>
									<p>{error}</p>
								</Banner>
							) : null}
						</BlockStack>
					</div>
				) : null}
			</div>

			{section === "dashboard" && context ? (
				<DashboardSection
					context={context}
					copy={polarisCopy}
					onSelectSection={setSection}
					onSyncStore={syncStore}
					syncBusy={busyAction === "sync"}
					syncReport={hasWebhookError ? syncReport : null}
					onReconnect={() => {
						if (!context.auth.authUrl) return;
						navigateOutOfAdminIframe(context.auth.authUrl);
					}}
				/>
			) : null}

			{section === "billing" && context ? (
				<BillingSection
					context={context}
					copy={polarisCopy}
					onSelectSection={setSection}
					onActivatePlan={activatePlan}
					onOpenPortal={openBillingPortal}
					busyAction={busyAction}
				/>
			) : null}

			{section === "widget" && context ? (
				<WidgetSection
						config={widgetConfig}
						collections={collections}
						currentPlan={context.billing.plan || "ondemand"}
						onChange={setWidgetConfig}
						onSave={saveWidget}
						onUploadLogo={uploadLogo}
						onUploadHeroBackground={uploadHeroBackground}
						busy={busyAction === "widget"}
						logoUploading={busyAction === "logo-upload"}
					heroUploading={heroUploading}
				/>
			) : null}

			{section === "size-charts" ? (
				<SizeChartsSection
						collections={collections}
						withStoreQuery={withStoreQuery}
						onNotice={(message) => {
							setNotice(message);
							setError(null);
						}}
					onError={(message) => {
						setError(message);
					}}
				/>
			) : null}

			{section === "analytics" ? (
				<AnalyticsSection
					days={days}
					onChangeDays={setDays}
					onReload={loadAnalytics}
					busy={busyAction === "analytics"}
					data={analytics}
				/>
			) : null}

			{section === "try-on-marketing" ? (
				<TryOnMarketingSection
					shopName={context?.store.name || context?.store.url || store.url}
					withStoreQuery={withStoreQuery}
					planLocked={!whatsappMarketingEnabled}
					onUpgrade={() => setSection("billing")}
					onNotice={(message) => {
						setNotice(message);
						setError(null);
					}}
					onError={(message) => {
						setError(message);
					}}
				/>
			) : null}
		</div>
	);
}

type PolarisDashboardCopy = {
	title: string;
	subtitle: string;
	helpBefore: string;
	helpLink: string;
	loadingData: string;
	accountInfo: string;
	store: string;
	currentPlan: string;
	billingStatus: string;
	noPlan: string;
	active: string;
	inactive: string;
	pending: string;
	cancelled: string;
	none: string;
	monthlyUsage: string;
	imagesGenerated: string;
	remaining: string;
	noPlanActive: string;
	noPlanMessage: string;
	quickActions: string;
	managePlan: string;
	choosePlan: string;
	configureWidget: string;
	configureSizeCharts: string;
	viewAnalytics: string;
	bestPracticesTitle: string;
	bestPracticesSubtitle: string;
	bestPractices: string[];
	aboutOmafit: string;
	aboutDescription: string;
	learnMore: string;
	support: string;
	billingBack: string;
	billingUsageTitle: string;
	billingAvailablePlans: string;
	billingAvailablePlansSub: string;
};

function getBillingBadgeProps(
	status: string | null | undefined,
	copy: PolarisDashboardCopy,
): { tone: "success" | "warning" | "critical" | "info"; label: string } {
	const normalized = String(status || "").toLowerCase();
	if (!normalized) return { tone: "critical", label: copy.noPlan };
	if (normalized === "active") return { tone: "success", label: copy.active };
	if (normalized === "pending") return { tone: "warning", label: copy.pending };
	if (normalized === "cancelled" || normalized === "canceled")
		return { tone: "critical", label: copy.cancelled };
	if (normalized === "inactive") return { tone: "critical", label: copy.inactive };
	return { tone: "info", label: status || copy.noPlan };
}

function DashboardSection({
	context,
	copy,
	onReconnect,
	onSelectSection,
	onSyncStore,
	syncBusy,
	syncReport,
}: {
	context: OmafitAdminContext;
	copy: PolarisDashboardCopy;
	onReconnect: () => void;
	onSelectSection: (section: SectionId) => void;
	onSyncStore: () => Promise<void>;
	syncBusy: boolean;
	syncReport: WebhookSyncReport | null;
}) {
	const { t } = useI18n();
	const usage = context.billing.usage;
	const isActive = String(context.billing.status || "").toLowerCase() === "active";
	const currentPlan = isActive ? context.billing.plan : null;
	const statusBadge = getBillingBadgeProps(context.billing.status, copy);
	const imagesIncluded = usage.imagesIncluded;
	const imagesUsed = usage.imagesUsed;
	const percentage = Math.max(0, Math.min(100, Math.round(Number(usage.percentage) || 0)));
	const percentageLabel = (usage as typeof usage & { percentageLabel?: string }).percentageLabel || `${percentage}%`;
	const usageLabel =
		usage.unlimited || imagesIncluded <= 0
			? String(imagesUsed)
			: `${imagesUsed} / ${imagesIncluded} (${percentageLabel})`;

	return (
		<Page title={copy.title} subtitle={copy.subtitle}>
			<Layout>
				<Layout.Section>
					<Banner tone="info">
						<Text as="p" variant="bodyMd">
							{copy.helpBefore}
							<a
								href="https://www.youtube.com/watch?v=PjvUxpgHik4&t=4s"
								target="_blank"
								rel="noopener noreferrer"
							>
								{copy.helpLink}
							</a>
						</Text>
					</Banner>
				</Layout.Section>

				{!context.auth.connected ? (
					<Layout.Section>
						<Banner
							tone="warning"
							title={t("dashboard.authStatus")}
							action={{ content: t("nav.reconnect"), onAction: onReconnect }}
						>
							<p>{t("dashboard.reconnectNeeded")}</p>
						</Banner>
					</Layout.Section>
				) : null}

				{syncReport ? (
					<Layout.Section>
						<Banner
							tone="warning"
							title={t("dashboard.syncStore")}
							action={{
								content: syncBusy ? t("common.loading") : t("dashboard.syncStore"),
								onAction: () => void onSyncStore(),
							}}
						>
							<p>{syncReport.reason || t("dashboard.syncHint")}</p>
						</Banner>
					</Layout.Section>
				) : null}

				{context.privacy?.dataRequests?.length ? (
					<Layout.Section>
						<Banner tone="warning">
							<BlockStack gap="200">
								<Text as="p" variant="bodyMd">
									{t("dashboard.privacyDataRequest", {
										count: context.privacy.dataRequests.length,
									})}
								</Text>
								<BlockStack gap="100">
									{context.privacy.dataRequests.map((request) => (
										<Text
											as="p"
											variant="bodySm"
											key={`${request.requestId}-${request.createdAt}`}
										>
											{request.createdAt
												? new Date(request.createdAt).toLocaleString()
												: request.requestId}
											{request.measurements?.[0]?.height
												? ` · ${request.measurements[0].height} cm`
												: ""}
											{request.measurements?.[0]?.weight
												? ` · ${request.measurements[0].weight} kg`
												: ""}
											{request.sessions?.[0]?.recommended_size
												? ` · ${request.sessions[0].recommended_size}`
												: ""}
										</Text>
									))}
								</BlockStack>
							</BlockStack>
						</Banner>
					</Layout.Section>
				) : null}

				<Layout.Section>
					<Card>
						<BlockStack gap="400">
							<Text variant="headingMd" as="h2">
								{copy.accountInfo}
							</Text>

							<BlockStack gap="300">
								<InlineStack align="space-between" blockAlign="center">
									<Text as="span" variant="bodyMd" tone="subdued">
										{copy.store}
									</Text>
									<Text as="span" variant="bodyMd" fontWeight="semibold">
										{context.store.name || context.store.url || "—"}
									</Text>
								</InlineStack>

								<InlineStack align="space-between" blockAlign="center">
									<Text as="span" variant="bodyMd" tone="subdued">
										{copy.currentPlan}
									</Text>
									<Text as="span" variant="bodyMd" fontWeight="semibold">
										{currentPlan
											? getPlanDisplayName(context.billing.plans, currentPlan)
											: copy.none}
									</Text>
								</InlineStack>

								<InlineStack align="space-between" blockAlign="center">
									<Text as="span" variant="bodyMd" tone="subdued">
										{copy.billingStatus}
									</Text>
									<Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
								</InlineStack>
							</BlockStack>
						</BlockStack>
					</Card>
				</Layout.Section>

				{isActive ? (
					<Layout.Section>
						<Card>
							<BlockStack gap="400">
								<Text variant="headingMd" as="h2">
									{copy.monthlyUsage}
								</Text>

								<BlockStack gap="300">
									<InlineStack align="space-between" blockAlign="center">
										<Text as="span" variant="bodyLg" fontWeight="semibold">
											{copy.imagesGenerated}
										</Text>
										<Text as="span" variant="bodyLg" fontWeight="bold">
											{usageLabel}
										</Text>
									</InlineStack>

									{!usage.unlimited && imagesIncluded > 0 ? (
										<ProgressBar
											progress={percentage}
											tone={percentage > 70 ? "highlight" : "success"}
										/>
									) : null}

									{!usage.unlimited && imagesIncluded > 0 ? (
										<InlineStack align="space-between" blockAlign="center">
											<Text as="span" variant="bodySm" tone="subdued">
												{copy.remaining}
											</Text>
											<Text as="span" variant="bodySm" fontWeight="semibold">
												{Math.max(0, imagesIncluded - imagesUsed)}
											</Text>
										</InlineStack>
									) : null}
								</BlockStack>
							</BlockStack>
						</Card>
					</Layout.Section>
				) : (
					<Layout.Section>
						<Banner tone="warning" title={copy.noPlanActive}>
							<p>{copy.noPlanMessage}</p>
						</Banner>
					</Layout.Section>
				)}

				<Layout.Section>
					<Card>
						<BlockStack gap="400">
							<Text variant="headingMd" as="h2">
								{copy.quickActions}
							</Text>

							<BlockStack gap="300">
								<Button
									variant="primary"
									fullWidth
									onClick={() => onSelectSection("billing")}
								>
									{currentPlan ? copy.managePlan : copy.choosePlan}
								</Button>

								<Button fullWidth onClick={() => onSelectSection("widget")}>
									{copy.configureWidget}
								</Button>

								<Button fullWidth onClick={() => onSelectSection("size-charts")}>
									{copy.configureSizeCharts}
								</Button>

								<Button fullWidth onClick={() => onSelectSection("analytics")}>
									{copy.viewAnalytics}
								</Button>
							</BlockStack>
						</BlockStack>
					</Card>
				</Layout.Section>

				<Layout.Section>
					<Card>
						<BlockStack gap="300">
							<Text variant="headingMd" as="h2">
								{copy.bestPracticesTitle}
							</Text>
							<Text as="p" variant="bodyMd" tone="subdued">
								{copy.bestPracticesSubtitle}
							</Text>
							<BlockStack gap="200">
								{copy.bestPractices.map((line) => (
									<Text as="p" variant="bodyMd" key={line}>
										{line}
									</Text>
								))}
							</BlockStack>
						</BlockStack>
					</Card>
				</Layout.Section>

				<Layout.Section>
					<Card>
						<BlockStack gap="300">
							<Text variant="headingMd" as="h2">
								{copy.aboutOmafit}
							</Text>
							<Text as="p" variant="bodyMd" tone="subdued">
								{copy.aboutDescription}
							</Text>
							<InlineStack gap="200">
								<Button url="https://omafit.co" external>
									{copy.learnMore}
								</Button>
								<Button url="mailto:contato@omafit.co" external>
									{copy.support}
								</Button>
							</InlineStack>
						</BlockStack>
					</Card>
				</Layout.Section>
			</Layout>
		</Page>
	);
}

type BillingInterval = "monthly" | "annual";

function BillingSection({
	context,
	copy,
	onSelectSection,
	onActivatePlan,
	onOpenPortal,
	busyAction,
}: {
	context: OmafitAdminContext;
	copy: PolarisDashboardCopy;
	onSelectSection: (section: SectionId) => void;
	onActivatePlan: (planId: string, billingInterval?: BillingInterval) => Promise<void>;
	onOpenPortal: () => Promise<void>;
	busyAction: string | null;
}) {
	const { t } = useI18n();
	const isActive = String(context.billing.status || "").toLowerCase() === "active";
	const statusBadge = getBillingBadgeProps(context.billing.status, copy);
	const usage = context.billing.usage;
	const percentage = Math.max(0, Math.min(100, Math.round(Number(usage.percentage) || 0)));
	const stripe = context.billing.stripe;
	const stripeStatusLabel = (() => {
		if (!stripe?.configured) return null;
		const status = String(stripe.paymentStatus || "").toLowerCase();
		if (status === "active" || status === "trialing") return t("billing.stripeActive");
		if (status === "past_due") return t("billing.stripePastDue");
		if (status === "canceled") return t("billing.stripeCanceled");
		return stripe.hasPaymentMethod ? t("billing.stripeActive") : null;
	})();

	const hasActiveSubscription = Boolean(stripe?.subscriptionId) && isActive;
	const currentInterval: BillingInterval | null =
		hasActiveSubscription && (stripe?.billingInterval === "annual" || stripe?.billingInterval === "monthly")
			? stripe.billingInterval
			: null;
	const [selectedInterval, setSelectedInterval] = useState<BillingInterval>(currentInterval || "monthly");
	const [intervalTouched, setIntervalTouched] = useState(false);
	useEffect(() => {
		if (!intervalTouched && currentInterval) setSelectedInterval(currentInterval);
	}, [currentInterval, intervalTouched]);
	const annualAvailability = stripe?.annualAvailability;
	const annualOffered =
		stripe?.configured !== false &&
		(!annualAvailability || Object.values(annualAvailability).some(Boolean));
	const chooseInterval = (interval: BillingInterval) => {
		setIntervalTouched(true);
		setSelectedInterval(interval);
	};

	return (
		<Page
			title={t("billing.title")}
			subtitle={t("billing.subtitle")}
			backAction={{
				content: copy.billingBack,
				onAction: () => onSelectSection("dashboard"),
			}}
			secondaryActions={
				stripe?.configured && stripe?.hasPaymentMethod
					? [
							{
								content:
									busyAction === "billing-portal"
										? t("common.loading")
										: t("billing.managePayment"),
								onAction: () => void onOpenPortal(),
								disabled: busyAction === "billing-portal",
							},
						]
					: undefined
			}
		>
			<Layout>
				{!isActive ? (
					<Layout.Section>
						<Banner tone="warning">
							<p>{copy.noPlanMessage}</p>
						</Banner>
					</Layout.Section>
				) : null}

				{isActive ? (
					<Layout.Section>
						<Card>
							<BlockStack gap="400">
								<InlineStack align="space-between" blockAlign="center" wrap>
									<Text as="h2" variant="headingMd">
										{copy.billingUsageTitle}
									</Text>
									<InlineStack gap="200">
										<Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
										{stripeStatusLabel ? <Badge tone="info">{stripeStatusLabel}</Badge> : null}
									</InlineStack>
								</InlineStack>

								<BlockStack gap="200">
									<InlineStack align="space-between" blockAlign="center">
										<Text as="span" variant="bodyMd" tone="subdued">
											{t("billing.currentPlan")}
										</Text>
										<Text as="span" variant="bodyMd" fontWeight="semibold">
											{getPlanDisplayName(context.billing.plans, context.billing.plan)}
										</Text>
									</InlineStack>

									<InlineStack align="space-between" blockAlign="center">
										<Text as="span" variant="bodyMd" tone="subdued">
											{copy.imagesGenerated}
										</Text>
										<Text as="span" variant="bodyMd" fontWeight="semibold">
											{usage.unlimited || usage.imagesIncluded <= 0
												? String(usage.imagesUsed)
												: `${usage.imagesUsed} / ${usage.imagesIncluded}`}
										</Text>
									</InlineStack>

									{!usage.unlimited && usage.imagesIncluded > 0 ? (
										<ProgressBar
											progress={percentage}
											tone={percentage > 70 ? "highlight" : "success"}
										/>
									) : null}

									{!usage.unlimited && usage.imagesIncluded > 0 ? (
										<InlineStack align="space-between" blockAlign="center">
											<Text as="span" variant="bodySm" tone="subdued">
												{t("billing.remaining")}
											</Text>
											<Text as="span" variant="bodySm" fontWeight="semibold">
												{Math.max(0, usage.imagesIncluded - usage.imagesUsed)}
											</Text>
										</InlineStack>
									) : null}
								</BlockStack>
							</BlockStack>
						</Card>
					</Layout.Section>
				) : null}

				<Layout.Section>
					<BlockStack gap="400">
						<InlineStack align="space-between" blockAlign="center" wrap gap="300">
							<BlockStack gap="100">
								<Text as="h2" variant="headingMd">
									{copy.billingAvailablePlans}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{copy.billingAvailablePlansSub}
								</Text>
							</BlockStack>
							{annualOffered ? (
								<ButtonGroup variant="segmented">
									<Button
										pressed={selectedInterval === "monthly"}
										onClick={() => chooseInterval("monthly")}
									>
										{t("billing.intervalMonthly")}
									</Button>
									<Button
										pressed={selectedInterval === "annual"}
										onClick={() => chooseInterval("annual")}
									>
										{t("billing.intervalAnnual")}
									</Button>
								</ButtonGroup>
							) : null}
						</InlineStack>

						<InlineGrid columns={{ xs: 1, sm: 2, md: 3 }} gap="400">
							{context.billing.plans.map((plan) => {
								const isCurrentPlan = plan.id === context.billing.plan && isActive;
								const planAnnualConfigured = annualAvailability
									? annualAvailability[plan.id] !== false
									: true;
								const annualRequested = selectedInterval === "annual" && Boolean(plan.annualPriceUsd);
								const annualUnavailable = annualRequested && !planAnnualConfigured;
								const showAnnual = annualRequested && planAnnualConfigured;
								const cardInterval: BillingInterval = showAnnual ? "annual" : "monthly";
								const isCurrent =
									isCurrentPlan && currentInterval === cardInterval;
								const isBusy = busyAction === `plan:${plan.id}`;
								const annualLabel = plan.annualPriceUsd
									? `$${plan.annualPriceUsd.toLocaleString("en-US")}`
									: "";
								const priceLabel = (plan as typeof plan & { customPricing?: boolean }).customPricing
									? t("billing.planCustomPricing")
									: showAnnual
										? `${annualLabel}${t("billing.perYear")}`
										: plan.monthlyPrice > 0
											? `${formatMoney(plan.monthlyPrice, plan.currency)}${t("billing.perMonth")}`
											: t("billing.free");

								return (
									<Card key={plan.id}>
										<BlockStack gap="400">
											<InlineStack align="space-between" blockAlign="center" wrap>
												<Text as="h3" variant="headingMd">
													{plan.name}
												</Text>
												{isCurrent ? (
													<Badge tone="success">{t("billing.currentPlanBadge")}</Badge>
												) : null}
											</InlineStack>

											<Text as="p" variant="headingXl">
												{priceLabel}
											</Text>

											<BlockStack gap="100">
												{plan.trialDays ? (
													<Text as="p" variant="bodySm" tone="subdued">
														{t("billing.trialDays", { days: plan.trialDays })}
													</Text>
												) : null}
												{plan.annualPriceUsd && planAnnualConfigured ? (
													<Text as="p" variant="bodySm" tone="subdued">
														{showAnnual
															? `${t("billing.annualEquivalent")}: $${Math.round(plan.annualPriceUsd / 12).toLocaleString("en-US")}${t("billing.perMonth")}`
															: `${t("billing.annualPrice")}: ${annualLabel}${t("billing.perYear")}`}
														{plan.annualDiscountUsd
															? ` (${t("billing.annualDiscount", {
																	amount: `$${plan.annualDiscountUsd.toLocaleString("en-US")}`,
																})})`
															: ""}
													</Text>
												) : null}
												<Text as="p" variant="bodySm" tone="subdued">
													{t("billing.planIncludes")}:{" "}
													{plan.unlimitedTryOn ? t("billing.unlimited") : plan.imagesIncluded}
												</Text>
												<Text as="p" variant="bodySm" tone="subdued">
													{t("billing.pricePerExtra")}:{" "}
													{plan.unlimitedTryOn
														? t("billing.planEnterpriseExtra")
														: formatMoney(plan.pricePerExtraImage, plan.currency)}
												</Text>
											</BlockStack>

											{plan.featureKeys?.length ? (
												<>
													<Divider />
													<BlockStack gap="100">
														{plan.featureKeys.map((key) => (
															<Text as="p" variant="bodySm" key={key}>
																• {t(key)}
															</Text>
														))}
													</BlockStack>
												</>
											) : null}

											<Button
												variant={isCurrent ? "secondary" : "primary"}
												fullWidth
												loading={isBusy}
												disabled={isBusy || annualUnavailable || isCurrent}
												onClick={() => void onActivatePlan(plan.id, cardInterval)}
											>
												{annualUnavailable
													? t("billing.annualUnavailable")
													: isCurrent
													? t("billing.currentPlanBadge")
													: isCurrentPlan && currentInterval
														? cardInterval === "annual"
															? t("billing.switchToAnnual")
															: t("billing.switchToMonthly")
														: isActive
															? t("billing.switchPlan")
															: t("billing.subscribePlan")}
											</Button>
										</BlockStack>
									</Card>
								);
							})}
						</InlineGrid>
					</BlockStack>
				</Layout.Section>
			</Layout>
		</Page>
	);
}

export function OmafitAdminApp(props: AdminAppProps) {
	const normalized = String(props.store.language || "pt").toLowerCase();
	const polarisLocale = normalized.startsWith("pt")
		? ptBRTranslations
		: normalized.startsWith("es")
			? esTranslations
			: enTranslations;
	return (
		<AdminErrorBoundary>
			<PolarisAppProvider i18n={polarisLocale}>
				<I18nProvider locale={props.store.language}>
					<AppContent {...props} />
				</I18nProvider>
			</PolarisAppProvider>
		</AdminErrorBoundary>
	);
}

class AdminErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
	state = { error: null as Error | null };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	componentDidCatch(error: Error) {
		console.error("[Omafit Admin] Render error:", error);
	}

	render() {
		if (this.state.error) {
			return (
				<div style={{ minHeight: "100vh", padding: 32, fontFamily: "Inter, system-ui, sans-serif" }}>
					<div
						style={{
							maxWidth: 720,
							margin: "0 auto",
							background: "#fff",
							border: "1px solid #e5e7eb",
							borderRadius: 18,
							padding: 24,
						}}
					>
						<h1 style={{ marginTop: 0 }}>Omafit</h1>
						<p>Nao foi possivel renderizar o painel.</p>
						<pre
							style={{
								whiteSpace: "pre-wrap",
								wordBreak: "break-word",
								background: "#f8fafc",
								padding: 12,
								borderRadius: 12,
							}}
						>
							{this.state.error.message}
						</pre>
					</div>
				</div>
			);
		}
		return this.props.children;
	}
}
