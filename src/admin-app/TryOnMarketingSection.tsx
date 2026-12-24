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
	InlineStack,
	Layout,
	Modal,
	Page,
	Select,
	Spinner,
	Tabs,
	Text,
	TextField,
} from "@shopify/polaris";
import { brandColors, subtleTextStyle } from "./adminUi";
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
	emailItems?: RecoveryItem[];
	whatsappItems?: RecoveryItem[];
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
	const [selectedTab, setSelectedTab] = useState<number>(0);
	const [emailSubject, setEmailSubject] = useState("");
	const [emailMessage, setEmailMessage] = useState("");
	const [whatsappMessage, setWhatsappMessage] = useState("");
	const [emailModalItem, setEmailModalItem] = useState<RecoveryItem | null>(null);
	const [emailModalSubject, setEmailModalSubject] = useState("");
	const [emailModalBody, setEmailModalBody] = useState("");
	const [emailRecoveryItems, setEmailRecoveryItems] = useState<RecoveryItem[]>([]);
	const [recoveryItems, setRecoveryItems] = useState<RecoveryItem[]>([]);
	const [captureEmailEnabled, setCaptureEmailEnabled] = useState(true);
	const [captureWhatsappEnabled, setCaptureWhatsappEnabled] = useState(true);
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
				setEmailRecoveryItems(Array.isArray(reengRes.emailItems) ? reengRes.emailItems : []);
				setRecoveryItems(Array.isArray(reengRes.whatsappItems) ? reengRes.whatsappItems : []);
				setCaptureEmailEnabled(
					(reengRes.settings?.captureEmailEnabled ?? reengRes.settings?.capture_email_enabled) !== false,
				);
				setCaptureWhatsappEnabled(
					(reengRes.settings?.captureWhatsappEnabled ?? reengRes.settings?.capture_whatsapp_enabled) !== false,
				);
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
			onError(error instanceof Error ? error.message : t("feedback.error"));
		} finally {
			setSyncingTemplate(false);
		}
	};

	const saveRecoverySettings = async (overrides: {
		whatsappAutoEnabled?: boolean;
		abandonmentWindowMinutes?: number;
		captureEmailEnabled?: boolean;
		captureWhatsappEnabled?: boolean;
		emailSubject?: string;
		emailMessage?: string;
		whatsappMessage?: string;
	}) => {
		const prevAuto = whatsappAutoEnabled;
		const prevWindow = abandonmentWindowMinutes;
		const prevCaptureEmail = captureEmailEnabled;
		const prevCaptureWhatsapp = captureWhatsappEnabled;
		const nextAuto = overrides.whatsappAutoEnabled ?? whatsappAutoEnabled;
		const nextWindowMinutes = overrides.abandonmentWindowMinutes ?? abandonmentWindowMinutes;
		const nextCaptureEmail = overrides.captureEmailEnabled ?? captureEmailEnabled;
		const nextCaptureWhatsapp = overrides.captureWhatsappEnabled ?? captureWhatsappEnabled;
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
			product_handles: [],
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
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
					<strong>{t("tryOnMarketing.connectionTitle")}</strong>
					<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
						<span style={{ ...subtleTextStyle, fontSize: 12 }}>
							{t("tryOnMarketing.templateLabel", { name: DEFAULT_RECOVERY_TEMPLATE_NAME })}:
						</span>
						{templateStatusPill(connection.templateStatus, t)}
					</div>
				</div>
				{connection.connected ? (
					<span style={{ ...subtleTextStyle, color: "#1a7f37" }}>
						{t("tryOnMarketing.connected", { phone: connection.displayPhone || "WhatsApp" })}
					</span>
				) : (
					<span style={subtleTextStyle}>{t("tryOnMarketing.connectHint")}</span>
				)}
				<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
					<button
						type="button"
						className="omafit-admin-btn omafit-admin-btn--primary"
						disabled={!connection.embeddedSignupReady || connectingEmbedded}
						onClick={() => void connectWithEmbeddedSignup()}
					>
						{t("tryOnMarketing.connectBusinessButton")}
					</button>
					{connection.connected ? (
						<button
							type="button"
							className="omafit-admin-btn omafit-admin-btn--secondary"
							disabled={syncingTemplate}
							onClick={() => void syncRecoveryTemplate()}
						>
							{t("tryOnMarketing.templateSyncButton")}
						</button>
					) : null}
					<button
						type="button"
						className="omafit-admin-btn omafit-admin-btn--secondary"
						onClick={() => setShowConnectionForm((open) => !open)}
					>
						{t("tryOnMarketing.manualSetupToggle")} {showConnectionForm ? "▲" : "▼"}
					</button>
				</div>
				{!connection.embeddedSignupReady ? (
					<span style={{ ...subtleTextStyle, fontSize: 12 }}>{t("tryOnMarketing.embeddedSignupNotReady")}</span>
				) : null}
				<div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(0,0,0,0.04)", display: "grid", gap: 4 }}>
					<strong style={{ fontSize: 12 }}>
						{t("tryOnMarketing.templatePreviewTitle")} ({DEFAULT_RECOVERY_TEMPLATE_NAME})
					</strong>
					<span style={{ ...subtleTextStyle, fontSize: 12 }}>{t("tryOnMarketing.templatePreviewBody")}</span>
				</div>
				{showConnectionForm ? (
					<div style={{ display: "grid", gap: 10, paddingTop: 8, borderTop: "1px solid rgba(0,0,0,0.08)" }}>
						<strong style={{ fontSize: 13 }}>{t("tryOnMarketing.manualSetupTitle")}</strong>
						<a
							href={META_WHATSAPP_MANAGER_URL}
							target="_blank"
							rel="noopener noreferrer"
							className="omafit-admin-btn omafit-admin-btn--secondary"
							style={{ textAlign: "center", textDecoration: "none" }}
						>
							{t("tryOnMarketing.openMeta")}
						</a>
						<ol style={{ margin: 0, paddingLeft: 20, ...subtleTextStyle }}>
							<li>{t("tryOnMarketing.connectionStep1")}</li>
							<li>{t("tryOnMarketing.connectionStep2")}</li>
							<li>{t("tryOnMarketing.connectionStep3")}</li>
						</ol>
						<label>
							{t("tryOnMarketing.metaPhoneId")}
							<span style={{ display: "block", fontSize: 12, opacity: 0.75 }}>
								{t("tryOnMarketing.metaPhoneIdHelp")}
							</span>
							<input
								className="omafit-admin-input"
								value={phoneNumberId}
								onChange={(e) => setPhoneNumberId(e.target.value)}
							/>
						</label>
						<label>
							{t("tryOnMarketing.metaAccessToken")}
							<span style={{ display: "block", fontSize: 12, opacity: 0.75 }}>
								{t("tryOnMarketing.metaAccessTokenHelp")}
							</span>
							<input
								className="omafit-admin-input"
								type="password"
								value={accessToken}
								onChange={(e) => setAccessToken(e.target.value)}
							/>
						</label>
						<button
							type="button"
							className="omafit-admin-btn omafit-admin-btn--secondary"
							onClick={() => setShowAdvancedConnection((open) => !open)}
						>
							{t("tryOnMarketing.advancedSettings")} {showAdvancedConnection ? "▲" : "▼"}
						</button>
						{showAdvancedConnection ? (
							<label>
								{t("tryOnMarketing.wabaId")}
								<span style={{ display: "block", fontSize: 12, opacity: 0.75 }}>
									{t("tryOnMarketing.wabaIdHelp")}
								</span>
								<input className="omafit-admin-input" value={wabaId} onChange={(e) => setWabaId(e.target.value)} />
							</label>
						) : null}
						<button type="button" className="omafit-admin-btn omafit-admin-btn--primary" onClick={() => void connect()}>
							{t("tryOnMarketing.saveConnection")}
						</button>
					</div>
				) : null}

								</BlockStack>
							</Card>
						</Layout.Section>

				<Layout.Section>
				<Card>
				<BlockStack gap="200">
					<Text as="h2" variant="headingMd">{t("tryOnMarketing.metricsTitle")}</Text>
				<span style={subtleTextStyle}>
					{t("tryOnMarketing.metricsCustomers")}: {metrics?.opt_in_count ?? 0}
				</span>
				<span style={subtleTextStyle}>
					{t("tryOnMarketing.metricsCampaigns")}: {metrics?.campaigns_total ?? 0}
				</span>
				<span style={subtleTextStyle}>
					{t("tryOnMarketing.metricsSent")}: {metrics?.messages_sent ?? 0}
				</span>
				<span style={subtleTextStyle}>
					{t("tryOnMarketing.metricsDelivered")}: {metrics?.messages_delivered ?? 0}
				</span>
				</BlockStack>
				</Card>
				</Layout.Section>

				<Layout.Section>
				<Card>
				<BlockStack gap="300">
					<Text as="h2" variant="headingMd">{t("tryOnMarketing.newCampaignTitle")}</Text>
				<span style={subtleTextStyle}>
					{isExistingPhotoMode ? t("tryOnMarketing.campaignHintExisting") : t("tryOnMarketing.campaignHint")}
				</span>
				<label>
					{t("tryOnMarketing.campaignType")}
					<select
						className="omafit-admin-select"
						value={campaignMode}
						onChange={(e) => {
							setCampaignMode(e.target.value as CampaignMode);
							setPreview(null);
							setMessageCount(1);
						}}
					>
						<option value="personalized_tryon">{t("tryOnMarketing.campaignTypeNewCollection")}</option>
						<option value="existing_tryon">{t("tryOnMarketing.campaignTypeExisting")}</option>
					</select>
				</label>
				<label>
					{isExistingPhotoMode ? t("tryOnMarketing.collectionFilterOptional") : t("tryOnMarketing.collection")}
					<select
						className="omafit-admin-select"
						value={collectionHandle}
						onChange={(e) => {
							setCollectionHandle(e.target.value);
							setPreview(null);
							setMessageCount(1);
						}}
					>
						<option value="">
							{isExistingPhotoMode
								? t("tryOnMarketing.selectCollectionOptional")
								: t("tryOnMarketing.selectCollection")}
						</option>
					{collections.map((c) => (
						<option key={c.handle} value={c.handle}>
							{c.title || c.handle}
						</option>
					))}
					</select>
				</label>
				<input
					className="omafit-admin-input"
					placeholder={t("tryOnMarketing.campaignNamePlaceholder")}
					value={campaignName}
					onChange={(e) => setCampaignName(e.target.value)}
				/>
				<button type="button" className="omafit-admin-btn omafit-admin-btn--secondary" onClick={() => void handlePreview()}>
					{t("tryOnMarketing.previewAudience")}
				</button>
				{preview != null ? (
					maxMessageCount > 0 ? (
						<label>
							{t("tryOnMarketing.messageCount")} ({messageCount})
							<span style={{ display: "block", fontSize: 12, opacity: 0.75 }}>
								{t("tryOnMarketing.messageCountHelp", {
									max: capturedCustomers,
									eligible: preview.count ?? 0,
								})}
							</span>
							<input
								type="range"
								min={1}
								max={maxMessageCount}
								value={Math.min(Math.max(1, messageCount), maxMessageCount)}
								onChange={(e) => setMessageCount(Number(e.target.value))}
								style={{ width: "100%" }}
							/>
							<span style={subtleTextStyle}>
								{t(
									isExistingPhotoMode ? "tryOnMarketing.previewCostExisting" : "tryOnMarketing.previewCost",
									{ cost: selectedMessageCost.toFixed(2) },
								)}
							</span>
						</label>
					) : (
						<span style={subtleTextStyle}>{t("tryOnMarketing.noEligibleCustomers")}</span>
					)
				) : (
					<span style={subtleTextStyle}>{t("tryOnMarketing.messageCountHint", { max: capturedCustomers })}</span>
				)}
				<div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
					<button
						type="button"
						className="omafit-admin-btn omafit-admin-btn--primary"
						onClick={() => void createCampaign()}
						disabled={!preview || maxMessageCount < 1}
					>
						{t("tryOnMarketing.createCampaign")}
					</button>
				</div>
				</BlockStack>
				</Card>
				</Layout.Section>

				<Layout.Section>
				<Card>
				<BlockStack gap="300">
					<Text as="h2" variant="headingMd">{t("tryOnMarketing.campaignsTitle")}</Text>
				{campaigns.length === 0 ? (
					<span style={subtleTextStyle}>{t("tryOnMarketing.campaignsEmpty")}</span>
				) : (
					<div style={{ overflowX: "auto" }}>
						<table
							style={{
								width: "100%",
								borderCollapse: "collapse",
								fontSize: 14,
							}}
						>
							<thead>
								<tr>
									<th
										style={{
											textAlign: "left",
											padding: "10px 12px",
											borderBottom: `1px solid ${brandColors.cardBorder}`,
											color: brandColors.textMuted,
											fontWeight: 600,
										}}
									>
										{t("tryOnMarketing.campaignNameCol")}
									</th>
									<th
										style={{
											textAlign: "left",
											padding: "10px 12px",
											borderBottom: `1px solid ${brandColors.cardBorder}`,
											color: brandColors.textMuted,
											fontWeight: 600,
										}}
									>
										{t("tryOnMarketing.campaignStatusCol")}
									</th>
									<th
										style={{
											textAlign: "left",
											padding: "10px 12px",
											borderBottom: `1px solid ${brandColors.cardBorder}`,
											color: brandColors.textMuted,
											fontWeight: 600,
										}}
									>
										{t("tryOnMarketing.campaignScheduledCol")}
									</th>
								</tr>
							</thead>
							<tbody>
								{campaigns.map((campaign) => (
									<tr key={campaign.id}>
										<td
											style={{
												padding: "12px",
												borderBottom: `1px solid ${brandColors.cardBorder}`,
											}}
										>
											{campaign.name}
										</td>
										<td
											style={{
												padding: "12px",
												borderBottom: `1px solid ${brandColors.cardBorder}`,
											}}
										>
											{formatCampaignStatus(campaign.status, t)}
										</td>
										<td
											style={{
												padding: "12px",
												borderBottom: `1px solid ${brandColors.cardBorder}`,
												color: brandColors.textMuted,
											}}
										>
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
