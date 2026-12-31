import { useCallback, useEffect, useMemo, useState } from "react";
import { authorizedFetch } from "./adminFetch";
import {
	Badge,
	Banner,
	BlockStack,
	Box,
	Button,
	Card,
	Checkbox,
	Divider,
	InlineGrid,
	InlineStack,
	Layout,
	List,
	Modal,
	Page,
	RangeSlider,
	Select,
	Spinner,
	Tabs,
	Text,
	TextField,
} from "@shopify/polaris";
import { useI18n } from "./i18n";
import {
	DEFAULT_RECOVERY_TEMPLATE_NAME,
	type TemplateStatus,
	type WhatsappConnectionStatus,
	getWhatsappRecoveryMode,
	launchMetaEmbeddedSignup,
	normalizeDeliveryStatus,
	normalizeWhatsappConnectionStatus,
} from "./whatsappEmbeddedSignup";

const META_WHATSAPP_MANAGER_URL = "https://business.facebook.com/wa/manage/home/";
const WHATSAPP_MESSAGE_PRICE_USD = 0.07;

type Props = {
	withStoreQuery: (path: string) => string;
	collections: Array<{ handle: string; title: string }>;
	onNotice: (message: string) => void;
	onError: (message: string) => void;
	planLocked?: boolean;
	onUpgrade?: () => void;
};

type PreviewResponse = {
	count?: number;
	billable_recipients?: number;
	estimated_cost_usd?: number;
	generation_mode?: string;
};

type CampaignMode = "personalized_tryon" | "existing_tryon";

type RecoveryItem = {
	id: string;
	contactMasked?: string;
	productTitle?: string;
	productUrl?: string;
	recommendedSize?: string;
	status?: string;
	deliveryStatus?: string | null;
	lastDeliveryStatus?: string | null;
	lastSentAt?: string | null;
	eligible?: boolean;
	canResendWithConfirm?: boolean;
};

type ReengagementResponse = {
	settings?: {
		whatsappAutoEnabled?: boolean;
		whatsapp_auto_enabled?: boolean;
		captureEmailEnabled?: boolean;
		capture_email_enabled?: boolean;
		captureWhatsappEnabled?: boolean;
		capture_whatsapp_enabled?: boolean;
		abandonmentWindowMinutes?: number;
		abandonment_window_minutes?: number;
		abandonmentWindowHours?: number;
		emailSubject?: string;
		email_subject?: string;
		emailMessage?: string;
		email_message?: string;
		whatsappMessage?: string;
		whatsapp_message?: string;
	};
	emailConfigured?: boolean;
	emailItems?: RecoveryItem[];
	whatsappItems?: RecoveryItem[];
};

type CatalogProduct = {
	handle: string;
	title: string;
	imageUrl?: string | null;
	productUrl?: string | null;
};

function templateStatusPill(status: TemplateStatus, t: (key: string) => string) {
	const map: Record<TemplateStatus, { label: string; tone: "success" | "attention" | "critical" | "new" }> = {
		approved: { label: t("tryOnMarketing.templateApproved"), tone: "success" },
		pending: { label: t("tryOnMarketing.templatePending"), tone: "attention" },
		rejected: { label: t("tryOnMarketing.templateRejected"), tone: "critical" },
		not_created: { label: t("tryOnMarketing.templateNotCreated"), tone: "new" },
	};
	const pill = map[status];
	return <Badge tone={pill.tone}>{pill.label}</Badge>;
}

type CampaignRow = {
	id: string;
	name: string;
	status: string;
	scheduled_at?: string | null;
	started_at?: string | null;
	created_at?: string | null;
};

function formatCampaignStatus(status: string | null | undefined, t: (key: string) => string) {
	const key = String(status || "").trim();
	if (!key) return "—";
	const translationKey = `tryOnMarketing.campaignStatus.${key}`;
	const translated = t(translationKey);
	return translated === translationKey ? key : translated;
}

function formatCampaignDate(campaign: CampaignRow) {
	const raw = campaign.scheduled_at || campaign.started_at || campaign.created_at;
	if (!raw) return null;
	const date = new Date(raw);
	return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
	const response = await authorizedFetch(url, options);
	const payload = await response.json().catch(() => ({}));
	if (!response.ok) {
		throw new Error(payload.error || "Request failed");
	}
	return payload as T;
}

export function TryOnMarketingSection({
	withStoreQuery,
	collections,
	onNotice,
	onError,
	planLocked = false,
	onUpgrade,
}: Props) {
	const { t } = useI18n();
	const [loading, setLoading] = useState(true);
	const [connection, setConnection] = useState<WhatsappConnectionStatus>(() => normalizeWhatsappConnectionStatus(null));
	const [connectingEmbedded, setConnectingEmbedded] = useState(false);
	const [syncingTemplate, setSyncingTemplate] = useState(false);
	const [disconnecting, setDisconnecting] = useState(false);
	const [selectedTab, setSelectedTab] = useState<number>(0);
	const [emailSubject, setEmailSubject] = useState("");
	const [emailMessage, setEmailMessage] = useState("");
	const [whatsappMessage, setWhatsappMessage] = useState("");
	const [emailModalItem, setEmailModalItem] = useState<RecoveryItem | null>(null);
	const [emailModalSubject, setEmailModalSubject] = useState("");
	const [emailModalBody, setEmailModalBody] = useState("");
	const [emailConfigured, setEmailConfigured] = useState(true);
	const [emailRecoveryItems, setEmailRecoveryItems] = useState<RecoveryItem[]>([]);
	const [catalogQuery, setCatalogQuery] = useState("");
	const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
	const [catalogLoading, setCatalogLoading] = useState(false);
	const [selectedProductHandles, setSelectedProductHandles] = useState<string[]>([]);
	const [recoveryItems, setRecoveryItems] = useState<RecoveryItem[]>([]);
	const [captureEmailEnabled, setCaptureEmailEnabled] = useState(true);
	const [captureWhatsappEnabled, setCaptureWhatsappEnabled] = useState(true);
	const [reengEnabled, setReengEnabled] = useState(false);
	const [whatsappAutoEnabled, setWhatsappAutoEnabled] = useState(false);
	const [abandonmentWindowMinutes, setAbandonmentWindowMinutes] = useState<number>(60);
	const [savingAutoToggle, setSavingAutoToggle] = useState(false);
	const [sendingRecoveryId, setSendingRecoveryId] = useState<string | null>(null);
	const [metrics, setMetrics] = useState<Record<string, number> | null>(null);
	const [phoneNumberId, setPhoneNumberId] = useState("");
	const [accessToken, setAccessToken] = useState("");
	const [wabaId, setWabaId] = useState("");
	const [campaignName, setCampaignName] = useState("");
	const [campaignMode, setCampaignMode] = useState<CampaignMode>("personalized_tryon");
	const [collectionHandle, setCollectionHandle] = useState("");
	const [preview, setPreview] = useState<PreviewResponse | null>(null);
	const [messageCount, setMessageCount] = useState(1);
	const [showConnectionForm, setShowConnectionForm] = useState(false);
	const [showAdvancedConnection, setShowAdvancedConnection] = useState(false);
	const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [conn, met, campRes, reengRes] = await Promise.all([
				fetchJson<Record<string, unknown>>(withStoreQuery("/api/whatsapp/connection")),
				fetchJson<Record<string, number>>(withStoreQuery("/api/whatsapp/metrics")),
				fetchJson<{ campaigns?: CampaignRow[] }>(withStoreQuery("/api/whatsapp/campaigns")).catch(() => ({
					campaigns: [],
				})),
				fetchJson<ReengagementResponse>(withStoreQuery("/api/reengagement")).catch(() => null),
			]);
			const normalizedConn = normalizeWhatsappConnectionStatus(conn);
			setConnection(normalizedConn);
			if (normalizedConn.wabaId) setWabaId((prev) => prev || normalizedConn.wabaId || "");
			setMetrics(met);
			setCampaigns(campRes.campaigns || []);
			if (reengRes) {
				setEmailConfigured(reengRes.emailConfigured !== false);
				setEmailRecoveryItems(Array.isArray(reengRes.emailItems) ? reengRes.emailItems : []);
				setRecoveryItems(Array.isArray(reengRes.whatsappItems) ? reengRes.whatsappItems : []);
				setCaptureEmailEnabled(
					(reengRes.settings?.captureEmailEnabled ?? reengRes.settings?.capture_email_enabled) !== false,
				);
				setCaptureWhatsappEnabled(
					(reengRes.settings?.captureWhatsappEnabled ?? reengRes.settings?.capture_whatsapp_enabled) !== false,
				);
				setReengEnabled(Boolean(reengRes.settings?.enabled));
				setWhatsappAutoEnabled(
					Boolean(reengRes.settings?.whatsappAutoEnabled ?? reengRes.settings?.whatsapp_auto_enabled),
				);
				const mins = Number(
					reengRes.settings?.abandonmentWindowMinutes ??
						reengRes.settings?.abandonment_window_minutes ??
						(reengRes.settings?.abandonmentWindowHours ? Number(reengRes.settings.abandonmentWindowHours) * 60 : 60),
				);
				if (Number.isFinite(mins) && mins > 0) setAbandonmentWindowMinutes(mins);
			}
		} catch (error) {
			onError(error instanceof Error ? error.message : t("tryOnMarketing.loadError"));
		} finally {
			setLoading(false);
		}
	}, [onError, t, withStoreQuery]);

	useEffect(() => {
		if (!planLocked) void load();
	}, [load, planLocked]);

	useEffect(() => {
		if (!connection.connected && !connection.embeddedSignupReady) {
			setShowConnectionForm(true);
		}
	}, [connection.connected, connection.embeddedSignupReady]);

	if (planLocked) {
		return (
			<Page title={t("tryOnMarketing.title")}>
				<Layout>
					<Layout.Section>
						<Card>
							<BlockStack gap="300">
								<Text as="p" variant="bodyMd" tone="subdued">
									{t("tryOnMarketing.planLocked")}
								</Text>
								{onUpgrade ? (
									<div>
										<Button variant="primary" onClick={onUpgrade}>
											{t("tryOnMarketing.viewPlans")}
										</Button>
									</div>
								) : null}
							</BlockStack>
						</Card>
					</Layout.Section>
				</Layout>
			</Page>
		);
	}

	const metaApiReady = getWhatsappRecoveryMode(connection) === "meta";

	const connect = async () => {
		try {
			await fetchJson(withStoreQuery("/api/whatsapp/connect"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					phone_number_id: phoneNumberId,
					access_token: accessToken,
					waba_id: wabaId || null,
				}),
			});
			setAccessToken("");
			onNotice(t("tryOnMarketing.connectSuccess"));
			setShowConnectionForm(false);
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
		}
	};

	const connectWithEmbeddedSignup = async () => {
		if (!connection.metaAppId || !connection.metaConfigId) return;
		setConnectingEmbedded(true);
		try {
			const auth = await launchMetaEmbeddedSignup({
				metaAppId: connection.metaAppId,
				metaConfigId: connection.metaConfigId,
			});
			await fetchJson(withStoreQuery("/api/whatsapp/embedded-signup/exchange"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					code: auth.code,
					waba_id: auth.waba_id || undefined,
					phone_number_id: auth.phone_number_id || undefined,
				}),
			});
			onNotice(t("tryOnMarketing.connectSuccess"));
			setShowConnectionForm(false);
			await load();
		} catch (error) {
			const msg = error instanceof Error ? error.message : "";
			if (msg === "embedded_signup_cancelled") {
				onNotice(t("tryOnMarketing.connectCancelled"));
			} else {
				onError(msg || t("feedback.error"));
			}
		} finally {
			setConnectingEmbedded(false);
		}
	};

	const syncRecoveryTemplate = async () => {
		setSyncingTemplate(true);
		try {
			await fetchJson(withStoreQuery("/api/whatsapp/templates/recovery/sync"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ template_name: DEFAULT_RECOVERY_TEMPLATE_NAME }),
			});
			onNotice(t("tryOnMarketing.templateSyncSuccess"));
			await load();
		} catch (error) {
			const rawMsg = error instanceof Error ? error.message : "";
			const isMissingWaba = /waba\s+not\s+connected|waba_id_missing|falta\s+o\s+waba\s*id/i.test(rawMsg);
			if (isMissingWaba) {
				setShowConnectionForm(true);
				setShowAdvancedConnection(true);
				onError(t("tryOnMarketing.missingWabaError"));
			} else {
				onError(rawMsg || t("feedback.error"));
			}
		} finally {
			setSyncingTemplate(false);
		}
	};

	const disconnectWhatsapp = async () => {
		setDisconnecting(true);
		try {
			await fetchJson(withStoreQuery("/api/whatsapp/connection"), {
				method: "DELETE",
			});
			setPhoneNumberId("");
			setAccessToken("");
			setWabaId("");
			onNotice(t("tryOnMarketing.disconnectSuccess"));
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("tryOnMarketing.disconnectError"));
		} finally {
			setDisconnecting(false);
		}
	};

	const saveRecoverySettings = async (overrides: {
		enabled?: boolean;
		whatsappAutoEnabled?: boolean;
		abandonmentWindowMinutes?: number;
		captureEmailEnabled?: boolean;
		captureWhatsappEnabled?: boolean;
		emailSubject?: string;
		emailMessage?: string;
		whatsappMessage?: string;
	}) => {
		const prevEnabled = reengEnabled;
		const prevAuto = whatsappAutoEnabled;
		const prevWindow = abandonmentWindowMinutes;
		const prevCaptureEmail = captureEmailEnabled;
		const prevCaptureWhatsapp = captureWhatsappEnabled;
		const nextAuto = overrides.whatsappAutoEnabled ?? whatsappAutoEnabled;
		const nextEnabled =
			overrides.enabled !== undefined ? Boolean(overrides.enabled) : nextAuto ? true : reengEnabled;
		const nextWindowMinutes = overrides.abandonmentWindowMinutes ?? abandonmentWindowMinutes;
		const nextCaptureEmail = overrides.captureEmailEnabled ?? captureEmailEnabled;
		const nextCaptureWhatsapp = overrides.captureWhatsappEnabled ?? captureWhatsappEnabled;
		setReengEnabled(nextEnabled);
		setWhatsappAutoEnabled(nextAuto);
		setAbandonmentWindowMinutes(nextWindowMinutes);
		setCaptureEmailEnabled(nextCaptureEmail);
		setCaptureWhatsappEnabled(nextCaptureWhatsapp);
		setSavingAutoToggle(true);
		try {
			await fetchJson(withStoreQuery("/api/reengagement/settings"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					enabled: nextEnabled,
					whatsappAutoEnabled: nextAuto,
					abandonmentWindowMinutes: nextWindowMinutes,
					captureEmailEnabled: nextCaptureEmail,
					captureWhatsappEnabled: nextCaptureWhatsapp,
					emailSubject: overrides.emailSubject ?? emailSubject,
					emailMessage: overrides.emailMessage ?? emailMessage,
					whatsappMessage: overrides.whatsappMessage ?? whatsappMessage,
				}),
			});
			onNotice(t("tryOnMarketing.recoverySettingsSaved"));
		} catch (error) {
			setReengEnabled(prevEnabled);
			setWhatsappAutoEnabled(prevAuto);
			setAbandonmentWindowMinutes(prevWindow);
			setCaptureEmailEnabled(prevCaptureEmail);
			setCaptureWhatsappEnabled(prevCaptureWhatsapp);
			onError(error instanceof Error ? error.message : t("feedback.error"));
		} finally {
			setSavingAutoToggle(false);
		}
	};

	const sendRecoveryItem = async (item: RecoveryItem, deliveryMode: "meta" | "manual") => {
		setSendingRecoveryId(item.id);
		try {
			const res = await fetchJson<{ waUrl?: string; deliveryMode?: string }>(
				withStoreQuery("/api/reengagement/send"),
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						abandonedTryonId: item.id,
						channel: "whatsapp",
						deliveryMode,
					}),
				},
			);
			if (deliveryMode === "manual" && res.waUrl && typeof window !== "undefined") {
				window.open(res.waUrl, "_blank", "noopener,noreferrer");
			}
			onNotice(
				deliveryMode === "meta"
					? t("tryOnMarketing.recoverySentMetaOk")
					: t("tryOnMarketing.recoverySentManualOk"),
			);
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
		} finally {
			setSendingRecoveryId(null);
		}
	};

	const renderTemplate = (tpl: string, item: RecoveryItem) =>
		String(tpl || "")
			.replace(/\{\{\s*produto\s*\}\}/gi, item.productTitle || "")
			.replace(/\{\{\s*tamanho\s*\}\}/gi, item.recommendedSize || "")
			.replace(/\{\{\s*link\s*\}\}/gi, item.productUrl || "");

	const openEmailModal = (item: RecoveryItem) => {
		setEmailModalItem(item);
		setEmailModalSubject(renderTemplate(emailSubject, item));
		setEmailModalBody(renderTemplate(emailMessage, item));
	};

	const sendEmailRecoveryItem = async () => {
		if (!emailModalItem) return;
		setSendingRecoveryId(emailModalItem.id);
		try {
			await fetchJson(withStoreQuery("/api/reengagement/send"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					abandonedTryonId: emailModalItem.id,
					channel: "email",
					subject: emailModalSubject,
					message: emailModalBody,
				}),
			});
			setEmailModalItem(null);
			onNotice(t("tryOnMarketing.emailSentOk"));
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
		} finally {
			setSendingRecoveryId(null);
		}
	};

	const isExistingPhotoMode = campaignMode === "existing_tryon";
	const capturedCustomers = metrics?.opt_in_count ?? 0;
	const missingWabaId = Boolean(connection.missingWabaId || (connection.connected && !connection.wabaId));
	const maxMessageCount = useMemo(() => {
		if (preview == null) return 0;
		const eligible = Math.max(0, preview.count ?? 0);
		const billable = Math.max(0, preview.billable_recipients ?? eligible);
		return Math.min(eligible, capturedCustomers, billable);
	}, [preview, capturedCustomers]);
	const selectedMessageCost = useMemo(
		() => (Number(messageCount) || 0) * WHATSAPP_MESSAGE_PRICE_USD,
		[messageCount],
	);

	useEffect(() => {
		if (preview == null || maxMessageCount < 1) return;
		setMessageCount(maxMessageCount);
	}, [preview, maxMessageCount]);

	const buildCampaignPayload = () => ({
		filter_json: {
			has_marketing_consent: true,
			has_photo_consent: !isExistingPhotoMode,
			tryon_since_days: 30,
			product_handles: selectedProductHandles,
		},
		promoted_collection_handles: collectionHandle ? [collectionHandle] : [],
		generation_mode: campaignMode,
	});

	const handlePreview = async () => {
		if (!isExistingPhotoMode && !collectionHandle) {
			onError(t("tryOnMarketing.selectCollectionError"));
			return;
		}
		try {
			const res = await fetchJson<PreviewResponse>(withStoreQuery("/api/whatsapp/segments/preview"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(buildCampaignPayload()),
			});
			setPreview(res);
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
		}
	};

	const createCampaign = async () => {
		if (!isExistingPhotoMode && !collectionHandle) {
			onError(t("tryOnMarketing.selectCollectionError"));
			return;
		}
		if (!preview) {
			onError(t("tryOnMarketing.previewRequired"));
			return;
		}
		const count = Number(messageCount);
		if (!Number.isFinite(count) || count < 1) {
			onError(t("tryOnMarketing.messageCountRequired"));
			return;
		}
		if (count > maxMessageCount) {
			onError(t("tryOnMarketing.messageCountExceeded", { max: maxMessageCount }));
			return;
		}
		try {
			const seg = await fetchJson<{ segment: { id: string } }>(withStoreQuery("/api/whatsapp/segments"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: isExistingPhotoMode
						? t("tryOnMarketing.segmentDefaultNameExisting")
						: t("tryOnMarketing.segmentDefaultName"),
					filter_json: {
						has_marketing_consent: true,
						has_photo_consent: !isExistingPhotoMode,
						tryon_since_days: 30,
						product_handles: selectedProductHandles,
					},
				}),
			});
			await fetchJson(withStoreQuery("/api/whatsapp/campaigns"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: campaignName || t("tryOnMarketing.newCampaignTitle"),
					segment_id: seg.segment.id,
					promoted_collection_handles: collectionHandle ? [collectionHandle] : [],
					promoted_product_handles: selectedProductHandles,
					generation_mode: campaignMode,
					max_recipients: count,
					materialize: true,
					confirm: true,
				}),
			});
			onNotice(t("tryOnMarketing.campaignCreated"));
			setCampaignName("");
			setPreview(null);
			setMessageCount(1);
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
		}
	};

	useEffect(() => {
		if (selectedTab !== 1) return;
		const q = catalogQuery.trim();
		if (!q && !collectionHandle) {
			setCatalogProducts([]);
			return;
		}
		let cancelled = false;
		const timer = setTimeout(async () => {
			setCatalogLoading(true);
			try {
				const params = new URLSearchParams();
				if (q) params.set("q", q);
				if (collectionHandle) params.set("collection_handles", collectionHandle);
				params.set("limit", "20");
				const baseUrl = withStoreQuery("/api/whatsapp/catalog-products");
				const sep = baseUrl.includes("?") ? "&" : "?";
				const res = await fetchJson<{ products?: CatalogProduct[] }>(`${baseUrl}${sep}${params.toString()}`);
				if (!cancelled) {
					setCatalogProducts(Array.isArray(res.products) ? res.products : []);
				}
			} catch {
				if (!cancelled) setCatalogProducts([]);
			} finally {
				if (!cancelled) setCatalogLoading(false);
			}
		}, 250);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [selectedTab, catalogQuery, collectionHandle, withStoreQuery]);

	if (loading) {
		return (
			<Page title={t("tryOnMarketing.title")}>
				<Layout>
					<Layout.Section>
						<Card>
							<BlockStack gap="400" inlineAlign="center">
								<Spinner size="large" />
								<Text as="p" variant="bodyMd">
									{t("tryOnMarketing.loading")}
								</Text>
							</BlockStack>
						</Card>
					</Layout.Section>
				</Layout>
			</Page>
		);
	}

	const pageTabs = [
		{ id: "email", content: `${t("tryOnMarketing.tabEmail")} (${emailRecoveryItems.length})` },
		{ id: "whatsapp", content: `${t("tryOnMarketing.tabWhatsapp")} (${recoveryItems.length})` },
		{ id: "settings", content: t("tryOnMarketing.tabSettings") },
	];

	const windowOptions = [
		{ label: t("tryOnMarketing.window5m"), value: "5" },
		{ label: t("tryOnMarketing.window15m"), value: "15" },
		{ label: t("tryOnMarketing.window30m"), value: "30" },
		{ label: t("tryOnMarketing.window1h"), value: "60" },
		{ label: t("tryOnMarketing.window2h"), value: "120" },
		{ label: t("tryOnMarketing.window6h"), value: "360" },
		{ label: t("tryOnMarketing.window24h"), value: "1440" },
	];

	return (
		<Page title={t("tryOnMarketing.title")} subtitle={t("tryOnMarketing.subtitle")}>
			<Layout>
				<Layout.Section>
					<Banner tone="info">
						<p>{t("tryOnMarketing.introHelp")}</p>
					</Banner>
				</Layout.Section>

				<Layout.Section>
					<Card padding="0">
						<Tabs tabs={pageTabs} selected={selectedTab} onSelect={setSelectedTab}>
							<Box padding="400">
								{selectedTab === 0 ? (
									<BlockStack gap="300">
										<Text as="h2" variant="headingMd">
											{t("tryOnMarketing.tabEmail")}
										</Text>
										{!emailConfigured ? (
											<Banner tone="warning">
												<p>{t("tryOnMarketing.emailNotConfigured")}</p>
											</Banner>
										) : null}
										{emailRecoveryItems.length > 0 ? (
											<BlockStack gap="200">
												{emailRecoveryItems.map((item) => {
													const badge = normalizeDeliveryStatus(item.deliveryStatus || item.lastDeliveryStatus);
													const isSending = sendingRecoveryId === item.id;
													const canSend = item.eligible !== false || Boolean(item.canResendWithConfirm);
													return (
														<Box
															key={item.id}
															background="bg-surface-secondary"
															padding="300"
															borderRadius="200"
														>
															<InlineStack align="space-between" blockAlign="center" gap="200" wrap>
																<BlockStack gap="100">
																	<Text as="span" variant="bodyMd" fontWeight="semibold">
																		{`${item.contactMasked || "—"} · ${item.productTitle || "—"}${item.recommendedSize && item.recommendedSize !== "—" ? ` (${item.recommendedSize})` : ""}`}
																	</Text>
																	{badge ? (
																		<div>
																			<Badge>{t(`tryOnMarketing.deliveryStatus.${badge.key}`)}</Badge>
																		</div>
																	) : null}
																</BlockStack>
																<Button
																	variant="primary"
																	disabled={!canSend || isSending}
																	loading={isSending}
																	onClick={() => openEmailModal(item)}
																>
																	{t("tryOnMarketing.sendEmail")}
																</Button>
															</InlineStack>
														</Box>
													);
												})}
											</BlockStack>
										) : (
											<Text as="p" variant="bodySm" tone="subdued">
												{t("tryOnMarketing.recoveryEmptyEmail")}
											</Text>
										)}
									</BlockStack>
								) : null}

								{selectedTab === 1 ? (
									<BlockStack gap="400">
										<InlineStack align="space-between" blockAlign="center" gap="200" wrap>
											<Text as="h2" variant="headingMd">
												{t("tryOnMarketing.recoveryTitle")}
											</Text>
											<Badge tone={metaApiReady ? "success" : "info"}>
												{metaApiReady
													? t("tryOnMarketing.recoveryModeMeta")
													: t("tryOnMarketing.recoveryModeManual")}
											</Badge>
										</InlineStack>
										{recoveryItems.length > 0 ? (
											<BlockStack gap="200">
												{recoveryItems.map((item) => {
													const badge = normalizeDeliveryStatus(item.deliveryStatus || item.lastDeliveryStatus);
													const isSending = sendingRecoveryId === item.id;
													const canSend = item.eligible !== false || Boolean(item.canResendWithConfirm);
													return (
														<Box
															key={item.id}
															background="bg-surface-secondary"
															padding="300"
															borderRadius="200"
														>
															<InlineStack align="space-between" blockAlign="center" gap="200" wrap>
																<BlockStack gap="100">
																	<Text as="span" variant="bodyMd" fontWeight="semibold">
																		{`${item.contactMasked || "—"} · ${item.productTitle || "—"}${item.recommendedSize && item.recommendedSize !== "—" ? ` (${item.recommendedSize})` : ""}`}
																	</Text>
																	{badge ? (
																		<div>
																			<Badge>{t(`tryOnMarketing.deliveryStatus.${badge.key}`)}</Badge>
																		</div>
																	) : null}
																</BlockStack>
																<InlineStack gap="200" wrap>
																	{metaApiReady ? (
																		<Button
																			variant="primary"
																			disabled={!canSend || isSending}
																			loading={isSending}
																			onClick={() => void sendRecoveryItem(item, "meta")}
																		>
																			{t("tryOnMarketing.recoverySendMeta")}
																		</Button>
																	) : null}
																	<Button
																		variant={metaApiReady ? "secondary" : "primary"}
																		disabled={!canSend || isSending}
																		onClick={() => void sendRecoveryItem(item, "manual")}
																	>
																		{t("tryOnMarketing.recoverySendManual")}
																	</Button>
																</InlineStack>
															</InlineStack>
														</Box>
													);
												})}
											</BlockStack>
										) : (
											<Text as="p" variant="bodySm" tone="subdued">
												{t("tryOnMarketing.recoveryEmpty")}
											</Text>
										)}
									</BlockStack>
								) : null}

								{selectedTab === 2 ? (
									<BlockStack gap="400">
										<Text as="h2" variant="headingMd">
											{t("tryOnMarketing.captureSettingsTitle")}
										</Text>
										<Checkbox
											label={t("tryOnMarketing.captureEmailLabel")}
											helpText={t("tryOnMarketing.captureEmailHelp")}
											checked={captureEmailEnabled}
											disabled={savingAutoToggle}
											onChange={(checked) => void saveRecoverySettings({ captureEmailEnabled: checked })}
										/>
										<Checkbox
											label={t("tryOnMarketing.captureWhatsappLabel")}
											helpText={t("tryOnMarketing.captureWhatsappHelp")}
											checked={captureWhatsappEnabled}
											disabled={savingAutoToggle}
											onChange={(checked) => void saveRecoverySettings({ captureWhatsappEnabled: checked })}
										/>
										<Checkbox
											label={t("tryOnMarketing.recoveryAutoToggle")}
											helpText={
												metaApiReady
													? t("tryOnMarketing.recoveryAutoHelp")
													: t("tryOnMarketing.recoveryAutoRequiresMeta")
											}
											checked={whatsappAutoEnabled}
											disabled={!metaApiReady || savingAutoToggle}
											onChange={(checked) => void saveRecoverySettings({ whatsappAutoEnabled: checked })}
										/>
										<div style={{ maxWidth: 260 }}>
											<Select
												label={t("tryOnMarketing.windowLabel")}
												options={windowOptions}
												value={String(abandonmentWindowMinutes)}
												disabled={savingAutoToggle}
												onChange={(value) =>
													void saveRecoverySettings({ abandonmentWindowMinutes: Number(value) || 60 })
												}
											/>
										</div>

										<Divider />

										<Text as="h3" variant="headingMd">
											{t("tryOnMarketing.templatesTitle")}
										</Text>
										<Text as="p" variant="bodySm" tone="subdued">
											{t("tryOnMarketing.templatesHelp")}
										</Text>
										<TextField
											label={t("tryOnMarketing.emailSubjectLabel")}
											value={emailSubject}
											onChange={setEmailSubject}
											autoComplete="off"
										/>
										<TextField
											label={t("tryOnMarketing.emailMessageLabel")}
											value={emailMessage}
											onChange={setEmailMessage}
											multiline={4}
											autoComplete="off"
										/>
										<TextField
											label={t("tryOnMarketing.whatsappMessageLabel")}
											value={whatsappMessage}
											onChange={setWhatsappMessage}
											multiline={4}
											autoComplete="off"
										/>
										<InlineStack align="end">
											<Button
												variant="primary"
												loading={savingAutoToggle}
												onClick={() =>
													void saveRecoverySettings({
														emailSubject,
														emailMessage,
														whatsappMessage,
													})
												}
											>
												{t("tryOnMarketing.saveTemplates")}
											</Button>
										</InlineStack>
									</BlockStack>
								) : null}
							</Box>
						</Tabs>
					</Card>
				</Layout.Section>

				{selectedTab === 1 ? (
					<>
						<Layout.Section>
							<Card>
								<BlockStack gap="300">
									<InlineStack align="space-between" blockAlign="center" gap="200" wrap>
										<Text as="h2" variant="headingMd">
											{t("tryOnMarketing.connectionTitle")}
										</Text>
										<InlineStack gap="200" blockAlign="center" wrap>
											<Text as="span" variant="bodySm" tone="subdued">
												{`${t("tryOnMarketing.templateLabel", { name: DEFAULT_RECOVERY_TEMPLATE_NAME })}:`}
											</Text>
											{templateStatusPill(connection.templateStatus, t)}
										</InlineStack>
									</InlineStack>

									{connection.connected && !missingWabaId ? (
										<Text as="p" variant="bodySm" tone="success">
											{t("tryOnMarketing.connected", { phone: connection.displayPhone || "WhatsApp" })}
										</Text>
									) : missingWabaId ? (
										<BlockStack gap="200">
											<div>
												<Badge tone="attention">{t("tryOnMarketing.missingWabaBadge")}</Badge>
											</div>
											<Banner tone="warning">
												<p>{t("tryOnMarketing.missingWabaBanner")}</p>
											</Banner>
										</BlockStack>
									) : (
										<Text as="p" variant="bodySm" tone="subdued">
											{t("tryOnMarketing.connectHint")}
										</Text>
									)}

									<InlineStack gap="200" wrap>
										<Button
											variant="primary"
											disabled={!connection.embeddedSignupReady || connectingEmbedded}
											loading={connectingEmbedded}
											onClick={() => void connectWithEmbeddedSignup()}
										>
											{t("tryOnMarketing.connectBusinessButton")}
										</Button>
										{connection.connected ? (
											<Button
												disabled={syncingTemplate || missingWabaId}
												loading={syncingTemplate}
												onClick={() => void syncRecoveryTemplate()}
											>
												{t("tryOnMarketing.templateSyncButton")}
											</Button>
										) : null}
										<Button onClick={() => setShowConnectionForm((open) => !open)}>
											{`${t("tryOnMarketing.manualSetupToggle")} ${showConnectionForm ? "▲" : "▼"}`}
										</Button>
										{connection.connected || missingWabaId ? (
											<Button
												variant="plain"
												tone="critical"
												loading={disconnecting}
												disabled={connectingEmbedded || syncingTemplate}
												onClick={() => void disconnectWhatsapp()}
											>
												{t("tryOnMarketing.disconnectButton")}
											</Button>
										) : null}
									</InlineStack>

									{!connection.embeddedSignupReady ? (
										<Text as="p" variant="bodySm" tone="subdued">
											{t("tryOnMarketing.embeddedSignupNotReady")}
										</Text>
									) : null}

									<Box background="bg-surface-secondary" padding="300" borderRadius="200">
										<BlockStack gap="100">
											<Text as="span" variant="bodySm" fontWeight="semibold">
												{`${t("tryOnMarketing.templatePreviewTitle")} (${DEFAULT_RECOVERY_TEMPLATE_NAME})`}
											</Text>
											<Text as="p" variant="bodySm" tone="subdued">
												{t("tryOnMarketing.templatePreviewBody")}
											</Text>
										</BlockStack>
									</Box>

									{showConnectionForm ? (
										<>
											<Divider />
											<BlockStack gap="300">
												<Text as="h3" variant="headingSm">
													{t("tryOnMarketing.manualSetupTitle")}
												</Text>
												<div>
													<Button url={META_WHATSAPP_MANAGER_URL} external>
														{t("tryOnMarketing.openMeta")}
													</Button>
												</div>
												<List type="number">
													<List.Item>{t("tryOnMarketing.connectionStep1")}</List.Item>
													<List.Item>{t("tryOnMarketing.connectionStep2")}</List.Item>
													<List.Item>{t("tryOnMarketing.connectionStep3")}</List.Item>
												</List>
												<TextField
													label={t("tryOnMarketing.metaPhoneId")}
													helpText={t("tryOnMarketing.metaPhoneIdHelp")}
													value={phoneNumberId}
													onChange={setPhoneNumberId}
													autoComplete="off"
												/>
												<TextField
													label={t("tryOnMarketing.metaAccessToken")}
													helpText={t("tryOnMarketing.metaAccessTokenHelp")}
													type="password"
													value={accessToken}
													onChange={setAccessToken}
													autoComplete="off"
												/>
												<div>
													<Button onClick={() => setShowAdvancedConnection((open) => !open)}>
														{`${t("tryOnMarketing.advancedSettings")} ${showAdvancedConnection ? "▲" : "▼"}`}
													</Button>
												</div>
												{showAdvancedConnection ? (
													<TextField
														label={t("tryOnMarketing.wabaId")}
														helpText={t("tryOnMarketing.wabaIdHelp")}
														value={wabaId}
														onChange={setWabaId}
														autoComplete="off"
													/>
												) : null}
												<div>
													<Button variant="primary" onClick={() => void connect()}>
														{t("tryOnMarketing.saveConnection")}
													</Button>
												</div>
											</BlockStack>
										</>
									) : null}
								</BlockStack>
							</Card>
						</Layout.Section>

						<Layout.Section>
							<Card>
								<BlockStack gap="300">
									<Text as="h2" variant="headingMd">
										{t("tryOnMarketing.metricsTitle")}
									</Text>
									<InlineGrid columns={{ xs: 2, sm: 4 }} gap="300">
										<Box background="bg-surface-secondary" padding="300" borderRadius="200">
											<BlockStack gap="100">
												<Text as="span" variant="bodySm" tone="subdued">{t("tryOnMarketing.metricsCustomers")}</Text>
												<Text as="p" variant="headingLg">{String(metrics?.opt_in_count ?? 0)}</Text>
											</BlockStack>
										</Box>
										<Box background="bg-surface-secondary" padding="300" borderRadius="200">
											<BlockStack gap="100">
												<Text as="span" variant="bodySm" tone="subdued">{t("tryOnMarketing.metricsCampaigns")}</Text>
												<Text as="p" variant="headingLg">{String(metrics?.campaigns_total ?? 0)}</Text>
											</BlockStack>
										</Box>
										<Box background="bg-surface-secondary" padding="300" borderRadius="200">
											<BlockStack gap="100">
												<Text as="span" variant="bodySm" tone="subdued">{t("tryOnMarketing.metricsSent")}</Text>
												<Text as="p" variant="headingLg">{String(metrics?.messages_sent ?? 0)}</Text>
											</BlockStack>
										</Box>
										<Box background="bg-surface-secondary" padding="300" borderRadius="200">
											<BlockStack gap="100">
												<Text as="span" variant="bodySm" tone="subdued">{t("tryOnMarketing.metricsDelivered")}</Text>
												<Text as="p" variant="headingLg">{String(metrics?.messages_delivered ?? 0)}</Text>
											</BlockStack>
										</Box>
									</InlineGrid>
								</BlockStack>
							</Card>
						</Layout.Section>

						<Layout.Section>
							<Card>
								<BlockStack gap="400">
									<Text as="h2" variant="headingMd">
										{t("tryOnMarketing.newCampaignTitle")}
									</Text>
									<Text as="p" variant="bodySm" tone="subdued">
										{isExistingPhotoMode ? t("tryOnMarketing.campaignHintExisting") : t("tryOnMarketing.campaignHint")}
									</Text>

									<Select
										label={t("tryOnMarketing.campaignType")}
										options={[
											{ label: t("tryOnMarketing.campaignTypeNewCollection"), value: "personalized_tryon" },
											{ label: t("tryOnMarketing.campaignTypeExisting"), value: "existing_tryon" },
										]}
										value={campaignMode}
										onChange={(value) => {
											setCampaignMode(value as CampaignMode);
											setPreview(null);
											setMessageCount(1);
										}}
									/>

									<Select
										label={isExistingPhotoMode ? t("tryOnMarketing.collectionFilterOptional") : t("tryOnMarketing.collection")}
										options={[
											{
												label: isExistingPhotoMode
													? t("tryOnMarketing.selectCollectionOptional")
													: t("tryOnMarketing.selectCollection"),
												value: "",
											},
											...collections.map((c) => ({
												label: c.title || c.handle,
												value: c.handle,
											})),
										]}
										value={collectionHandle}
										onChange={(value) => {
											setCollectionHandle(value);
											setPreview(null);
											setMessageCount(1);
										}}
									/>

									<BlockStack gap="200">
										<TextField
											label={t("tryOnMarketing.catalogProductsLabel")}
											placeholder={t("tryOnMarketing.catalogProductsPlaceholder")}
											value={catalogQuery}
											onChange={setCatalogQuery}
											clearButton
											onClearButtonClick={() => setCatalogQuery("")}
											autoComplete="off"
										/>
										{catalogLoading ? (
											<Spinner size="small" />
										) : catalogProducts.length > 0 ? (
											<InlineStack gap="200" wrap>
												{catalogProducts.map((product) => {
													const active = selectedProductHandles.includes(product.handle);
													return (
														<Button
															key={product.handle}
															size="slim"
															variant={active ? "primary" : "secondary"}
															onClick={() => {
																setSelectedProductHandles((prev) =>
																	prev.includes(product.handle)
																		? prev.filter((h) => h !== product.handle)
																		: [...prev, product.handle],
																);
																setPreview(null);
															}}
														>
															{product.title || product.handle}
														</Button>
													);
												})}
											</InlineStack>
										) : catalogQuery.trim() ? (
											<Text as="p" variant="bodySm" tone="subdued">
												{t("tryOnMarketing.catalogProductsEmpty")}
											</Text>
										) : null}
									</BlockStack>

									<TextField
										label={t("tryOnMarketing.campaignNamePlaceholder")}
										placeholder={t("tryOnMarketing.campaignNamePlaceholder")}
										value={campaignName}
										onChange={setCampaignName}
										autoComplete="off"
									/>

									<div>
										<Button onClick={() => void handlePreview()}>
											{t("tryOnMarketing.previewAudience")}
										</Button>
									</div>

									{preview != null ? (
										maxMessageCount > 0 ? (
											<BlockStack gap="200">
												<RangeSlider
													output
													label={`${t("tryOnMarketing.messageCount")} (${messageCount})`}
													helpText={t("tryOnMarketing.messageCountHelp", {
														max: capturedCustomers,
														eligible: preview.count ?? 0,
													})}
													min={1}
													max={maxMessageCount}
													value={Math.min(Math.max(1, messageCount), maxMessageCount)}
													onChange={(val) => setMessageCount(Number(val))}
												/>
												<Text as="p" variant="bodySm" tone="subdued">
													{t(
														isExistingPhotoMode ? "tryOnMarketing.previewCostExisting" : "tryOnMarketing.previewCost",
														{ cost: selectedMessageCost.toFixed(2) },
													)}
												</Text>
											</BlockStack>
										) : (
											<Text as="p" variant="bodySm" tone="subdued">
												{t("tryOnMarketing.noEligibleCustomers")}
											</Text>
										)
									) : (
										<Text as="p" variant="bodySm" tone="subdued">
											{t("tryOnMarketing.messageCountHint", { max: capturedCustomers })}
										</Text>
									)}

									<div>
										<Button
											variant="primary"
											onClick={() => void createCampaign()}
											disabled={!preview || maxMessageCount < 1}
										>
											{t("tryOnMarketing.createCampaign")}
										</Button>
									</div>
								</BlockStack>
							</Card>
						</Layout.Section>

						<Layout.Section>
							<Card>
								<BlockStack gap="300">
									<Text as="h2" variant="headingMd">
										{t("tryOnMarketing.campaignsTitle")}
									</Text>
									{campaigns.length === 0 ? (
										<Text as="p" variant="bodySm" tone="subdued">
											{t("tryOnMarketing.campaignsEmpty")}
										</Text>
									) : (
										<div style={{ overflowX: "auto" }}>
											<table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
												<thead>
													<tr>
														<th style={{ textAlign: "left", padding: "10px 12px", borderBottom: "1px solid #E1E3E5", color: "#6D7175", fontWeight: 600 }}>
															{t("tryOnMarketing.campaignNameCol")}
														</th>
														<th style={{ textAlign: "left", padding: "10px 12px", borderBottom: "1px solid #E1E3E5", color: "#6D7175", fontWeight: 600 }}>
															{t("tryOnMarketing.campaignStatusCol")}
														</th>
														<th style={{ textAlign: "left", padding: "10px 12px", borderBottom: "1px solid #E1E3E5", color: "#6D7175", fontWeight: 600 }}>
															{t("tryOnMarketing.campaignScheduledCol")}
														</th>
													</tr>
												</thead>
												<tbody>
													{campaigns.map((campaign) => (
														<tr key={campaign.id}>
															<td style={{ padding: "12px", borderBottom: "1px solid #E1E3E5" }}>
																{campaign.name}
															</td>
															<td style={{ padding: "12px", borderBottom: "1px solid #E1E3E5" }}>
																<Badge>{formatCampaignStatus(campaign.status, t)}</Badge>
															</td>
															<td style={{ padding: "12px", borderBottom: "1px solid #E1E3E5", color: "#6D7175" }}>
																{formatCampaignDate(campaign) || t("tryOnMarketing.notScheduled")}
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									)}
								</BlockStack>
							</Card>
						</Layout.Section>
					</>
				) : null}
			</Layout>

			<Modal
				open={Boolean(emailModalItem)}
				onClose={() => setEmailModalItem(null)}
				title={t("tryOnMarketing.emailPreviewTitle")}
				primaryAction={{
					content: t("tryOnMarketing.confirmSendEmail"),
					onAction: () => void sendEmailRecoveryItem(),
					loading: Boolean(emailModalItem && sendingRecoveryId === emailModalItem.id),
				}}
				secondaryActions={[
					{
						content: t("common.cancel"),
						onAction: () => setEmailModalItem(null),
					},
				]}
			>
				<Modal.Section>
					<BlockStack gap="300">
						<TextField
							label={t("tryOnMarketing.emailSubjectLabel")}
							value={emailModalSubject}
							onChange={setEmailModalSubject}
							autoComplete="off"
						/>
						<TextField
							label={t("tryOnMarketing.emailMessageLabel")}
							value={emailModalBody}
							onChange={setEmailModalBody}
							multiline={5}
							autoComplete="off"
						/>
					</BlockStack>
				</Modal.Section>
			</Modal>
		</Page>
	);
}
