import { useCallback, useEffect, useMemo, useState } from "react";
import { authorizedFetch } from "./adminFetch";
import {
	Badge,
	Banner,
	BlockStack,
	Button,
	ButtonGroup,
	Card,
	InlineStack,
	Layout,
	Page,
	Spinner,
	Text,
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
	const [recoveryTab, setRecoveryTab] = useState<"email" | "whatsapp">("email");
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

	return (
		<Page title={t("tryOnMarketing.title")} subtitle={t("tryOnMarketing.subtitle")}>
			<Layout>
				<Layout.Section>
					<Banner tone="info">
						<p>{t("tryOnMarketing.introHelp")}</p>
					</Banner>
				</Layout.Section>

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
				<BlockStack gap="300">
					<InlineStack align="space-between" blockAlign="center" wrap gap="200">
						<Text as="h2" variant="headingMd">{t("tryOnMarketing.recoveryTitle")}</Text>
						<ButtonGroup variant="segmented">
							<Button pressed={recoveryTab === "email"} onClick={() => setRecoveryTab("email")}>
								{t("tryOnMarketing.tabEmail")}
							</Button>
							<Button pressed={recoveryTab === "whatsapp"} onClick={() => setRecoveryTab("whatsapp")}>
								{t("tryOnMarketing.tabWhatsapp")}
							</Button>
						</ButtonGroup>
					</InlineStack>
				{recoveryTab === "email" ? (
					<div style={{ display: "grid", gap: 12 }}>
						<label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
							<input
								type="checkbox"
								checked={captureEmailEnabled}
								disabled={savingAutoToggle}
								onChange={(e) => void saveRecoverySettings({ captureEmailEnabled: e.target.checked })}
								style={{ marginTop: 3 }}
							/>
							<span>
								<strong style={{ display: "block", fontSize: 13 }}>{t("tryOnMarketing.captureEmailLabel")}</strong>
								<span style={{ ...subtleTextStyle, fontSize: 12 }}>{t("tryOnMarketing.captureEmailHelp")}</span>
							</span>
						</label>
						{emailRecoveryItems.length > 0 ? (
							<div style={{ display: "grid", gap: 8 }}>
								{emailRecoveryItems.map((item) => (
									<div
										key={item.id}
										style={{
											display: "flex",
											justifyContent: "space-between",
											alignItems: "center",
											gap: 10,
											flexWrap: "wrap",
											padding: "10px 12px",
											borderRadius: 10,
											background: "rgba(0,0,0,0.03)",
										}}
									>
										<strong style={{ fontSize: 13 }}>
											{item.contactMasked || "—"} · {item.productTitle || "—"}
											{item.recommendedSize && item.recommendedSize !== "—" ? ` (${item.recommendedSize})` : ""}
										</strong>
									</div>
								))}
							</div>
						) : (
							<span style={subtleTextStyle}>{t("tryOnMarketing.recoveryEmptyEmail")}</span>
						)}
					</div>
				) : (
				<>
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
					<label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
						<input
							type="checkbox"
							checked={captureWhatsappEnabled}
							disabled={savingAutoToggle}
							onChange={(e) => void saveRecoverySettings({ captureWhatsappEnabled: e.target.checked })}
							style={{ marginTop: 3 }}
						/>
						<span>
							<strong style={{ display: "block", fontSize: 13 }}>{t("tryOnMarketing.captureWhatsappLabel")}</strong>
							<span style={{ ...subtleTextStyle, fontSize: 12 }}>{t("tryOnMarketing.captureWhatsappHelp")}</span>
						</span>
					</label>
					<span
						style={{
							padding: "3px 10px",
							borderRadius: 999,
							fontSize: 12,
							fontWeight: 600,
							background: metaApiReady ? "#dcfce7" : "#e0f2fe",
							color: metaApiReady ? "#15803d" : "#0369a1",
						}}
					>
						{metaApiReady ? t("tryOnMarketing.recoveryModeMeta") : t("tryOnMarketing.recoveryModeManual")}
					</span>
				</div>
				<label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: metaApiReady ? "pointer" : "not-allowed" }}>
					<input
						type="checkbox"
						checked={whatsappAutoEnabled}
						disabled={!metaApiReady || savingAutoToggle}
						onChange={(e) => void saveRecoverySettings({ whatsappAutoEnabled: e.target.checked })}
						style={{ marginTop: 3 }}
					/>
					<span>
						<strong style={{ display: "block", fontSize: 13 }}>{t("tryOnMarketing.recoveryAutoToggle")}</strong>
						<span style={{ ...subtleTextStyle, fontSize: 12 }}>
							{metaApiReady ? t("tryOnMarketing.recoveryAutoHelp") : t("tryOnMarketing.recoveryAutoRequiresMeta")}
						</span>
					</span>
				</label>
				<label style={{ display: "grid", gap: 4, maxWidth: 220 }}>
					<span style={{ fontSize: 12, fontWeight: 600 }}>{t("tryOnMarketing.windowLabel")}</span>
					<select
						className="omafit-admin-select"
						value={String(abandonmentWindowMinutes)}
						disabled={savingAutoToggle}
						onChange={(e) => void saveRecoverySettings({ abandonmentWindowMinutes: Number(e.target.value) || 60 })}
					>
						<option value="5">{t("tryOnMarketing.window5m")}</option>
						<option value="15">{t("tryOnMarketing.window15m")}</option>
						<option value="30">{t("tryOnMarketing.window30m")}</option>
						<option value="60">{t("tryOnMarketing.window1h")}</option>
						<option value="120">{t("tryOnMarketing.window2h")}</option>
						<option value="360">{t("tryOnMarketing.window6h")}</option>
						<option value="1440">{t("tryOnMarketing.window24h")}</option>
					</select>
				</label>
				{recoveryItems.length > 0 ? (
					<div style={{ display: "grid", gap: 8 }}>
						{recoveryItems.map((item) => {
							const badge = normalizeDeliveryStatus(item.deliveryStatus || item.lastDeliveryStatus);
							const isSending = sendingRecoveryId === item.id;
							const canSend = item.eligible !== false || Boolean(item.canResendWithConfirm);
							return (
								<div
									key={item.id}
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										gap: 10,
										flexWrap: "wrap",
										padding: "10px 12px",
										borderRadius: 10,
										background: "rgba(0,0,0,0.03)",
									}}
								>
									<div style={{ display: "grid", gap: 2 }}>
										<strong style={{ fontSize: 13 }}>
											{item.contactMasked || "—"} · {item.productTitle || "—"}
											{item.recommendedSize && item.recommendedSize !== "—" ? ` (${item.recommendedSize})` : ""}
										</strong>
										{badge ? (
											<span
												style={{
													display: "inline-block",
													width: "fit-content",
													padding: "2px 8px",
													borderRadius: 999,
													fontSize: 11,
													fontWeight: 600,
													background: badge.background,
													color: badge.color,
												}}
											>
												{t(`tryOnMarketing.deliveryStatus.${badge.key}`)}
											</span>
										) : null}
									</div>
									<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
										{metaApiReady ? (
											<button
												type="button"
												className="omafit-admin-btn omafit-admin-btn--primary"
												disabled={!canSend || isSending}
												onClick={() => void sendRecoveryItem(item, "meta")}
											>
												{t("tryOnMarketing.recoverySendMeta")}
											</button>
										) : null}
										<button
											type="button"
											className={metaApiReady ? "omafit-admin-btn omafit-admin-btn--secondary" : "omafit-admin-btn omafit-admin-btn--primary"}
											disabled={!canSend || isSending}
											onClick={() => void sendRecoveryItem(item, "manual")}
										>
											{t("tryOnMarketing.recoverySendManual")}
										</button>
									</div>
								</div>
							);
						})}
					</div>
				) : (
					<span style={subtleTextStyle}>{t("tryOnMarketing.recoveryEmpty")}</span>
				)}
				</>
				)}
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
			</Layout>
		</Page>
	);
}
