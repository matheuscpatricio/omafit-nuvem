import {
	Badge,
	Banner,
	BlockStack,
	Box,
	Button,
	Card,
	Checkbox,
	DataTable,
	Divider,
	InlineStack,
	Layout,
	Link,
	List,
	Modal,
	Page,
	Select,
	Spinner,
	Tabs,
	Text,
	TextField,
} from "@shopify/polaris";
import { useCallback, useEffect, useRef, useState } from "react";
import { KlaviyoIntegration } from "./KlaviyoIntegration";
import { authorizedFetch } from "./adminFetch";
import { useI18n } from "./i18n";
import { recoveryCopy, recoveryText } from "./recoveryCopy";
import {
	DEFAULT_RECOVERY_SETTINGS,
	RECOVERY_WINDOWS,
	type RecoverySettings,
	readRecoverySettings,
	recoveryErrorCode,
	renderRecoveryMessage,
} from "./recoverySettings";
import {
	DEFAULT_RECOVERY_TEMPLATE_NAME,
	type TemplateStatus,
	type WhatsappConnectionStatus,
	getWhatsappRecoveryMode,
	launchMetaEmbeddedSignup,
	normalizeDeliveryStatus,
	normalizeWhatsappConnectionStatus,
} from "./whatsappEmbeddedSignup";

const META_WHATSAPP_MANAGER_URL =
	"https://business.facebook.com/wa/manage/home/";
const TAB_KEYS = ["email", "whatsapp", "settings", "integrations"] as const;

type Props = {
	withStoreQuery: (path: string) => string;
	onNotice: (message: string) => void;
	onError: (message: string) => void;
	planLocked?: boolean;
	onUpgrade?: () => void;
	shopName?: string;
};

type RecoveryItem = {
	id: string;
	contactMasked?: string;
	productTitle?: string;
	productUrl?: string;
	recommendedSize?: string;
	tryonAt?: string;
	sessionCount?: number;
	status?: string;
	deliveryStatus?: string | null;
	lastDeliveryStatus?: string | null;
	lastSentAt?: string | null;
	eligible?: boolean;
	canResendWithConfirm?: boolean;
	blockReason?: string | null;
};

type ReengagementResponse = {
	settings?: Partial<RecoverySettings>;
	emailConfigured?: boolean;
	emailItems?: RecoveryItem[];
	whatsappItems?: RecoveryItem[];
	counts?: {
		email?: number;
		whatsapp?: number;
		sent?: number;
		recovered?: number;
	};
};

type Channel = "email" | "whatsapp";
type DeliveryMode = "meta" | "manual";

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
	const response = await authorizedFetch(url, options);
	const payload = await response.json().catch(() => ({}));
	if (!response.ok || (payload && payload.ok === false)) {
		throw new Error(recoveryErrorCode(payload) || "request_failed");
	}
	return payload as T;
}

function postJson(body?: unknown): RequestInit {
	return {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	};
}

function formatDateTime(iso: string | null | undefined, locale: string) {
	if (!iso) return "—";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "—";
	return date.toLocaleString(locale, {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function TryOnMarketingSection({
	withStoreQuery,
	onNotice,
	onError,
	planLocked = false,
	onUpgrade,
	shopName = "",
}: Props) {
	const { t, locale } = useI18n();
	const c = (key: string, vars?: Record<string, string | number>) =>
		recoveryText(locale, key, vars);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const [connection, setConnection] = useState<WhatsappConnectionStatus>(() =>
		normalizeWhatsappConnectionStatus(null),
	);
	const [connectingEmbedded, setConnectingEmbedded] = useState(false);
	const [syncingTemplate, setSyncingTemplate] = useState(false);
	const [disconnecting, setDisconnecting] = useState(false);
	const [savingConnection, setSavingConnection] = useState(false);
	const [selectedTab, setSelectedTab] = useState(0);
	const [period, setPeriod] = useState("30");
	const [statusFilter, setStatusFilter] = useState("all");
	const [data, setData] = useState<ReengagementResponse | null>(null);
	const [settings, setSettings] = useState<RecoverySettings>(
		DEFAULT_RECOVERY_SETTINGS,
	);
	const [saving, setSaving] = useState(false);
	const [sending, setSending] = useState(false);
	const sendLock = useRef(false);
	const requestId = useRef(0);
	const [modal, setModal] = useState<{
		item: RecoveryItem;
		channel: Channel;
	} | null>(null);
	const [modalMode, setModalMode] = useState<DeliveryMode>("manual");
	const [modalSubject, setModalSubject] = useState("");
	const [modalMessage, setModalMessage] = useState("");
	const [modalCoupon, setModalCoupon] = useState("");
	const [confirmResend, setConfirmResend] = useState(false);
	const [modalError, setModalError] = useState("");
	const [phoneNumberId, setPhoneNumberId] = useState("");
	const [accessToken, setAccessToken] = useState("");
	const [wabaId, setWabaId] = useState("");
	const [showConnectionForm, setShowConnectionForm] = useState(false);
	const [showAdvancedConnection, setShowAdvancedConnection] = useState(false);

	const loadedStore = useRef<string | null>(null);
	const onErrorRef = useRef(onError);
	onErrorRef.current = onError;

	const loadRecovery = useCallback(
		async (resetSettings = false) => {
			const id = ++requestId.current;
			setRefreshing(true);
			try {
				const params = new URLSearchParams({ period, status: statusFilter });
				const result = await fetchJson<ReengagementResponse>(
					withStoreQuery(`/api/reengagement?${params.toString()}`),
				);
				if (id !== requestId.current) return;
				setData(result);
				setLoadFailed(false);
				if (
					resetSettings ||
					loadedStore.current !== withStoreQuery("/api/reengagement")
				) {
					setSettings(readRecoverySettings(result.settings));
					loadedStore.current = withStoreQuery("/api/reengagement");
				}
			} catch {
				if (id !== requestId.current) return;
				setLoadFailed(true);
			} finally {
				if (id === requestId.current) {
					setRefreshing(false);
					setLoading(false);
				}
			}
		},
		[period, statusFilter, withStoreQuery],
	);

	const connectionLoaded = useRef(false);
	const loadConnection = useCallback(async () => {
		try {
			const raw = await fetchJson<Record<string, unknown>>(
				withStoreQuery("/api/whatsapp/connection"),
			);
			const normalized = normalizeWhatsappConnectionStatus(raw);
			setConnection(normalized);
			if (!connectionLoaded.current) {
				connectionLoaded.current = true;
				setShowConnectionForm(
					!normalized.connected && !normalized.embeddedSignupReady,
				);
			}
			if (normalized.wabaId) {
				const next = normalized.wabaId;
				setWabaId((prev) => prev || next);
			}
		} catch {
			onErrorRef.current(recoveryText(locale, "connectError"));
		}
	}, [locale, withStoreQuery]);

	useEffect(() => {
		if (!planLocked) void loadRecovery(false);
	}, [loadRecovery, planLocked]);

	useEffect(() => {
		if (!planLocked) void loadConnection();
	}, [loadConnection, planLocked]);

	const refreshAll = async () => {
		await Promise.all([loadRecovery(false), loadConnection()]);
	};

	const metaApiReady = getWhatsappRecoveryMode(connection) === "meta";
	const missingWabaId = Boolean(
		connection.missingWabaId || (connection.connected && !connection.wabaId),
	);

	const connect = async () => {
		setSavingConnection(true);
		try {
			await fetchJson(
				withStoreQuery("/api/whatsapp/connect"),
				postJson({
					phone_number_id: phoneNumberId,
					access_token: accessToken,
					waba_id: wabaId || null,
				}),
			);
			setAccessToken("");
			onNotice(t("tryOnMarketing.connectSuccess"));
			setShowConnectionForm(false);
			await refreshAll();
		} catch {
			onError(c("connectError"));
		} finally {
			setSavingConnection(false);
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
			await fetchJson(
				withStoreQuery("/api/whatsapp/embedded-signup/exchange"),
				postJson({
					code: auth.code,
					waba_id: auth.waba_id || undefined,
					phone_number_id: auth.phone_number_id || undefined,
				}),
			);
			onNotice(t("tryOnMarketing.connectSuccess"));
			setShowConnectionForm(false);
			await refreshAll();
		} catch (error) {
			if (
				error instanceof Error &&
				error.message === "embedded_signup_cancelled"
			) {
				onNotice(t("tryOnMarketing.connectCancelled"));
			} else {
				onError(c("connectError"));
			}
		} finally {
			setConnectingEmbedded(false);
		}
	};

	const syncRecoveryTemplate = async () => {
		setSyncingTemplate(true);
		try {
			await fetchJson(
				withStoreQuery("/api/whatsapp/templates/recovery/sync"),
				postJson({ template_name: DEFAULT_RECOVERY_TEMPLATE_NAME }),
			);
			onNotice(t("tryOnMarketing.templateSyncSuccess"));
			await refreshAll();
		} catch (error) {
			const raw = error instanceof Error ? error.message : "";
			if (
				/waba\s*not\s*connected|waba_id_missing|falta\s+o\s+waba\s*id/i.test(
					raw,
				)
			) {
				setSelectedTab(3);
				setShowConnectionForm(true);
				setShowAdvancedConnection(true);
				onError(t("tryOnMarketing.missingWabaError"));
			} else {
				onError(c("connectError"));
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
			await refreshAll();
		} catch {
			onError(t("tryOnMarketing.disconnectError"));
		} finally {
			setDisconnecting(false);
		}
	};

	const updateSettings = (patch: Partial<RecoverySettings>) =>
		setSettings((current) => ({ ...current, ...patch }));

	const saveSettings = async (overrides: Partial<RecoverySettings> = {}) => {
		if (saving || !data || loadFailed) return;
		const next = { ...settings, ...overrides };
		if (overrides.enabled === undefined && next.whatsappAutoEnabled)
			next.enabled = true;
		setSaving(true);
		try {
			const result = await fetchJson<{ settings?: Partial<RecoverySettings> }>(
				withStoreQuery("/api/reengagement/settings"),
				postJson({
					...next,
					abandonmentWindowHours: Math.max(
						1,
						Math.round(next.abandonmentWindowMinutes / 60),
					),
				}),
			);
			setSettings(readRecoverySettings(result.settings || next));
			onNotice(t("tryOnMarketing.recoverySettingsSaved"));
			await loadRecovery(false);
		} catch {
			onError(c("saveError"));
		} finally {
			setSaving(false);
		}
	};

	const openPreview = (
		item: RecoveryItem,
		channel: Channel,
		preferred: DeliveryMode = "manual",
	) => {
		const mode: DeliveryMode =
			channel === "whatsapp" && preferred === "meta" && metaApiReady
				? "meta"
				: "manual";
		setModal({ item, channel });
		setModalMode(mode);
		setModalCoupon(settings.couponCode);
		setModalSubject(
			renderRecoveryMessage(
				settings.emailSubject,
				item,
				settings.couponCode,
				shopName,
			),
		);
		setModalMessage(
			renderRecoveryMessage(
				channel === "whatsapp"
					? settings.whatsappMessage
					: settings.emailMessage,
				item,
				settings.couponCode,
				shopName,
			),
		);
		setConfirmResend(false);
		setModalError("");
	};

	const closePreview = () => {
		if (sendLock.current) return;
		setModal(null);
		setConfirmResend(false);
		setModalError("");
	};

	const needsResendConfirm = Boolean(
		modal?.item.lastSentAt || modal?.item.canResendWithConfirm,
	);
	const canConfirmSend =
		Boolean(modalMessage.trim()) && (!needsResendConfirm || confirmResend);

	const send = async () => {
		if (!modal || !canConfirmSend || sendLock.current) return;
		sendLock.current = true;
		setSending(true);
		setModalError("");
		const channel = modal.channel;
		const deliveryMode: DeliveryMode =
			channel === "whatsapp" ? modalMode : "manual";
		try {
			const result = await fetchJson<{ waUrl?: string; deliveryMode?: string }>(
				withStoreQuery("/api/reengagement/send"),
				postJson({
					abandonedTryonId: modal.item.id,
					channel,
					deliveryMode,
					subject: modalSubject,
					message: modalMessage,
					couponCode: modalCoupon,
					confirmResend,
				}),
			);
			if (channel === "whatsapp" && deliveryMode !== "meta" && result.waUrl) {
				window.open(result.waUrl, "_blank", "noopener,noreferrer");
			}
			setModal(null);
			setConfirmResend(false);
			onNotice(
				channel === "email"
					? t("tryOnMarketing.emailSentOk")
					: deliveryMode === "meta"
						? t("tryOnMarketing.recoverySentMetaOk")
						: t("tryOnMarketing.recoverySentManualOk"),
			);
			await loadRecovery(false);
		} catch (error) {
			const code = error instanceof Error ? error.message : "";
			setModalError(
				recoveryCopy[locale][`reason.${code}`]
					? c(`reason.${code}`)
					: c("sendError"),
			);
		} finally {
			sendLock.current = false;
			setSending(false);
		}
	};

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

	const emailItems = data?.emailItems || [];
	const whatsappItems = data?.whatsappItems || [];
	const tabs = [
		{
			id: "email",
			content: `${t("tryOnMarketing.tabEmail")} (${data?.counts?.email ?? emailItems.length})`,
		},
		{
			id: "whatsapp",
			content: `${t("tryOnMarketing.tabWhatsapp")} (${data?.counts?.whatsapp ?? whatsappItems.length})`,
		},
		{ id: "settings", content: t("tryOnMarketing.tabSettings") },
		{ id: "integrations", content: c("tabIntegrations") },
	];
	const activeTab = TAB_KEYS[selectedTab] || "email";
	const items = activeTab === "whatsapp" ? whatsappItems : emailItems;
	const busy = saving || refreshing || loadFailed || !data;

	const renderConnection = (compact: boolean) => {
		const labels: Record<
			TemplateStatus,
			{ label: string; tone: "success" | "attention" | "critical" | "new" }
		> = {
			approved: {
				label: t("tryOnMarketing.templateApproved"),
				tone: "success",
			},
			pending: {
				label: t("tryOnMarketing.templatePending"),
				tone: "attention",
			},
			rejected: {
				label: t("tryOnMarketing.templateRejected"),
				tone: "critical",
			},
			not_created: {
				label: t("tryOnMarketing.templateNotCreated"),
				tone: "new",
			},
		};
		const pill = labels[connection.templateStatus] || labels.not_created;
		return (
			<BlockStack gap="300">
				<InlineStack align="space-between" blockAlign="center" gap="200" wrap>
					<Text as="h2" variant="headingMd">
						{t("tryOnMarketing.connectionTitle")}
					</Text>
					<InlineStack gap="200" blockAlign="center" wrap>
						{!connection.connected && !missingWabaId ? (
							<Badge>{c("disconnected")}</Badge>
						) : null}
						<Text as="span" variant="bodySm" tone="subdued">
							{t("tryOnMarketing.templateLabel")}
						</Text>
						<Badge tone={pill.tone}>{pill.label}</Badge>
					</InlineStack>
				</InlineStack>
				{connection.connected && !missingWabaId ? (
					<Text as="p" variant="bodySm" tone="success">
						{t("tryOnMarketing.connected", {
							phone: connection.displayPhone || "WhatsApp",
						})}
					</Text>
				) : missingWabaId ? (
					<Banner tone="warning">
						<p>{t("tryOnMarketing.missingWabaBanner")}</p>
					</Banner>
				) : compact ? null : (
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
					<Button
						variant="plain"
						ariaExpanded={showConnectionForm}
						onClick={() => setShowConnectionForm((open) => !open)}
					>
						{t("tryOnMarketing.manualSetupToggle")}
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
				{!compact ? (
					<Box
						background="bg-surface-secondary"
						padding="300"
						borderRadius="200"
					>
						<BlockStack gap="100">
							<Text as="span" variant="bodySm" fontWeight="semibold">
								{t("tryOnMarketing.templatePreviewTitle")}
							</Text>
							<Text as="p" variant="bodySm" tone="subdued">
								{t("tryOnMarketing.templatePreviewBody")}
							</Text>
						</BlockStack>
					</Box>
				) : null}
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
								<Button
									onClick={() => setShowAdvancedConnection((open) => !open)}
								>
									{t("tryOnMarketing.advancedSettings")}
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
								<Button
									variant="primary"
									loading={savingConnection}
									disabled={!phoneNumberId.trim() || !accessToken.trim()}
									onClick={() => void connect()}
								>
									{t("tryOnMarketing.saveConnection")}
								</Button>
							</div>
						</BlockStack>
					</>
				) : null}
			</BlockStack>
		);
	};

	const autoToggle = (immediate: boolean) => (
		<Checkbox
			label={t("tryOnMarketing.recoveryAutoToggle")}
			helpText={
				metaApiReady
					? t("tryOnMarketing.recoveryAutoHelp")
					: t("tryOnMarketing.recoveryAutoRequiresMeta")
			}
			checked={settings.whatsappAutoEnabled}
			disabled={(!metaApiReady && !settings.whatsappAutoEnabled) || busy}
			onChange={(checked) => {
				if (immediate) {
					void saveSettings({
						whatsappAutoEnabled: checked,
						...(checked ? { enabled: true } : {}),
					});
				} else {
					updateSettings({
						whatsappAutoEnabled: checked,
						...(checked ? { enabled: true } : {}),
					});
				}
			}}
		/>
	);

	const rows = items.map((item) => {
		const delivery =
			activeTab === "whatsapp"
				? normalizeDeliveryStatus(
						item.deliveryStatus || item.lastDeliveryStatus || "",
					)
				: null;
		const canOpenSend = Boolean(
			!loadFailed &&
				!refreshing &&
				(item.eligible || item.canResendWithConfirm),
		);
		const reason =
			!item.eligible &&
			!item.canResendWithConfirm &&
			item.blockReason &&
			recoveryCopy[locale][`reason.${item.blockReason}`]
				? c(`reason.${item.blockReason}`)
				: "";
		const channel: Channel = activeTab === "whatsapp" ? "whatsapp" : "email";
		return [
			item.contactMasked || "—",
			<BlockStack gap="050" key={`${item.id}-product`}>
				<Text as="span" variant="bodyMd">
					{item.productUrl && /^https?:\/\//i.test(item.productUrl) ? (
						<Link url={item.productUrl} target="_blank">
							{item.productTitle || "—"}
						</Link>
					) : (
						item.productTitle || "—"
					)}
					{item.sessionCount && item.sessionCount > 1 ? (
						<Text as="span" variant="bodySm" tone="subdued">
							{` (+${item.sessionCount - 1})`}
						</Text>
					) : null}
				</Text>
				{item.recommendedSize && item.recommendedSize !== "—" ? (
					<Text as="span" variant="bodySm" tone="subdued">
						{c("size", { size: item.recommendedSize })}
					</Text>
				) : null}
			</BlockStack>,
			formatDateTime(item.tryonAt, locale),
			<BlockStack gap="050" key={`${item.id}-status`}>
				<InlineStack gap="100" wrap>
					{item.status === "recovered" ? (
						<Badge tone="success">{c("recovered")}</Badge>
					) : item.status === "unsubscribed" ? (
						<Badge tone="critical">{c("unsubscribed")}</Badge>
					) : (
						<Badge tone="attention">{c("abandoned")}</Badge>
					)}
					{delivery ? (
						<Badge
							tone={
								delivery.key === "failed"
									? "critical"
									: delivery.key === "sent"
										? "info"
										: "success"
							}
						>
							{t(`tryOnMarketing.deliveryStatus.${delivery.key}`)}
						</Badge>
					) : null}
				</InlineStack>
				{item.lastSentAt ? (
					<Text as="span" variant="bodySm" tone="subdued">
						{c("sentAt", { when: formatDateTime(item.lastSentAt, locale) })}
					</Text>
				) : null}
			</BlockStack>,
			canOpenSend ? (
				channel === "whatsapp" && metaApiReady ? (
					<InlineStack gap="150" wrap key={`${item.id}-action`}>
						<Button
							size="slim"
							variant={item.lastSentAt ? "secondary" : "primary"}
							onClick={() => openPreview(item, "whatsapp", "meta")}
						>
							{t("tryOnMarketing.recoverySendMeta")}
						</Button>
						<Button
							size="slim"
							onClick={() => openPreview(item, "whatsapp", "manual")}
						>
							{t("tryOnMarketing.recoverySendManual")}
						</Button>
					</InlineStack>
				) : (
					<Button
						key={`${item.id}-action`}
						size="slim"
						variant={item.lastSentAt ? "secondary" : "primary"}
						onClick={() => openPreview(item, channel, "manual")}
					>
						{item.lastSentAt
							? c("resend")
							: channel === "whatsapp"
								? t("tryOnMarketing.recoverySendManual")
								: c("send")}
					</Button>
				)
			) : (
				<BlockStack gap="050" key={`${item.id}-action`}>
					<div>
						<Button size="slim" disabled>
							{c("send")}
						</Button>
					</div>
					{reason ? (
						<Text as="span" variant="bodySm" tone="subdued">
							{reason}
						</Text>
					) : null}
				</BlockStack>
			),
		];
	});

	const limitOptions = (current: number) =>
		Array.from(new Set([1, 2, 3, current]))
			.sort((a, b) => a - b)
			.map((value) => ({ label: String(value), value: String(value) }));

	const windowLabel = (minutes: number) => {
		const keys: Record<number, string> = {
			5: "window5m",
			15: "window15m",
			30: "window30m",
			60: "window1h",
			120: "window2h",
			360: "window6h",
			1440: "window24h",
		};
		return t(`tryOnMarketing.${keys[minutes]}`);
	};

	const messageFields: Array<{
		key: "emailMessage" | "whatsappMessage";
		label: string;
	}> = [
		{ key: "emailMessage", label: t("tryOnMarketing.emailMessageLabel") },
		{ key: "whatsappMessage", label: t("tryOnMarketing.whatsappMessageLabel") },
	];
	const placeholders = [
		["insert.product", "produto"],
		["insert.size", "tamanho"],
		["insert.coupon", "cupom"],
		["insert.shop", "loja"],
	];

	return (
		<Page
			title={t("tryOnMarketing.title")}
			subtitle={t("tryOnMarketing.subtitle")}
		>
			<Layout>
				{loadFailed ? (
					<Layout.Section>
						<Banner tone="critical">
							<BlockStack gap="200">
								<p>{t("tryOnMarketing.loadError")}</p>
								<div>
									<Button
										loading={refreshing}
										onClick={() => void loadRecovery(false)}
									>
										{c("retry")}
									</Button>
								</div>
							</BlockStack>
						</Banner>
					</Layout.Section>
				) : null}
				<Layout.Section>
					<Card padding="0">
						<Tabs tabs={tabs} selected={selectedTab} onSelect={setSelectedTab}>
							<Box padding="400">
								{activeTab === "email" || activeTab === "whatsapp" ? (
									<BlockStack gap="400">
										{activeTab === "email" ? (
											<BlockStack gap="300">
												<Checkbox
													label={t("tryOnMarketing.captureEmailLabel")}
													helpText={t("tryOnMarketing.captureEmailHelp")}
													checked={settings.captureEmailEnabled}
													disabled={busy}
													onChange={(checked) =>
														void saveSettings({ captureEmailEnabled: checked })
													}
												/>
												{data?.emailConfigured === false ? (
													<Banner tone="warning">
														<p>{t("tryOnMarketing.emailNotConfigured")}</p>
													</Banner>
												) : null}
												<Divider />
											</BlockStack>
										) : (
											<BlockStack gap="300">
												<Checkbox
													label={t("tryOnMarketing.captureWhatsappLabel")}
													helpText={t("tryOnMarketing.captureWhatsappHelp")}
													checked={settings.captureWhatsappEnabled}
													disabled={busy}
													onChange={(checked) =>
														void saveSettings({
															captureWhatsappEnabled: checked,
														})
													}
												/>
												<InlineStack
													align="space-between"
													blockAlign="center"
													gap="200"
													wrap
												>
													<Badge tone={metaApiReady ? "success" : "info"}>
														{metaApiReady
															? t("tryOnMarketing.recoveryModeMeta")
															: t("tryOnMarketing.recoveryModeManual")}
													</Badge>
													{autoToggle(true)}
												</InlineStack>
												{renderConnection(true)}
												<Divider />
											</BlockStack>
										)}
										<InlineStack
											gap="300"
											align="space-between"
											blockAlign="end"
											wrap
										>
											<InlineStack gap="300" wrap>
												<div style={{ minWidth: 150 }}>
													<Select
														label={c("period")}
														options={[
															{ label: c("period7"), value: "7" },
															{ label: c("period30"), value: "30" },
															{ label: c("period90"), value: "90" },
															{ label: c("periodAll"), value: "all" },
														]}
														value={period}
														onChange={setPeriod}
														disabled={saving}
													/>
												</div>
												<div style={{ minWidth: 160 }}>
													<Select
														label={c("status")}
														options={[
															"all",
															"abandoned",
															"recovered",
															"unsubscribed",
														].map((value) => ({
															label: c(value),
															value,
														}))}
														value={statusFilter}
														onChange={setStatusFilter}
														disabled={saving}
													/>
												</div>
											</InlineStack>
											<InlineStack gap="200">
												<Badge tone="info">
													{c("sentCount", { count: data?.counts?.sent ?? 0 })}
												</Badge>
												<Badge tone="success">
													{c("recoveredCount", {
														count: data?.counts?.recovered ?? 0,
													})}
												</Badge>
											</InlineStack>
										</InlineStack>
										{refreshing ? (
											<InlineStack align="center">
												<Spinner size="small" />
											</InlineStack>
										) : rows.length ? (
											<DataTable
												columnContentTypes={[
													"text",
													"text",
													"text",
													"text",
													"text",
												]}
												headings={[
													c("contact"),
													c("productSize"),
													c("date"),
													c("status"),
													c("action"),
												]}
												rows={rows}
											/>
										) : !loadFailed ? (
											<Text as="p" tone="subdued">
												{activeTab === "whatsapp"
													? t("tryOnMarketing.recoveryEmpty")
													: t("tryOnMarketing.recoveryEmptyEmail")}
											</Text>
										) : null}
									</BlockStack>
								) : null}

								{activeTab === "settings" ? (
									<BlockStack gap="400">
										<Checkbox
											label={c("enable")}
											checked={settings.enabled}
											disabled={saving || loadFailed || !data}
											onChange={(checked) =>
												updateSettings({ enabled: checked })
											}
										/>
										{autoToggle(false)}
										<InlineStack gap="300" wrap>
											<div style={{ minWidth: 180 }}>
												<Select
													label={t("tryOnMarketing.windowLabel")}
													options={RECOVERY_WINDOWS.map((minutes) => ({
														label: windowLabel(minutes),
														value: String(minutes),
													}))}
													value={String(settings.abandonmentWindowMinutes)}
													onChange={(value) =>
														updateSettings({
															abandonmentWindowMinutes: Number(value),
														})
													}
													disabled={saving}
												/>
											</div>
											<div style={{ minWidth: 180 }}>
												<TextField
													label={c("coupon")}
													value={settings.couponCode}
													onChange={(value) =>
														updateSettings({ couponCode: value })
													}
													placeholder="VOLTA10"
													autoComplete="off"
													disabled={saving}
												/>
											</div>
											<div style={{ minWidth: 140 }}>
												<Select
													label={c("max7")}
													options={limitOptions(settings.maxPer7d)}
													value={String(settings.maxPer7d)}
													onChange={(value) =>
														updateSettings({ maxPer7d: Number(value) })
													}
													disabled={saving}
												/>
											</div>
											<div style={{ minWidth: 140 }}>
												<Select
													label={c("max30")}
													options={limitOptions(settings.maxPer30d)}
													value={String(settings.maxPer30d)}
													onChange={(value) =>
														updateSettings({ maxPer30d: Number(value) })
													}
													disabled={saving}
												/>
											</div>
										</InlineStack>
										{settings.maxPer30d < settings.maxPer7d ? (
											<Banner tone="warning">
												<p>{c("limitsHelp")}</p>
											</Banner>
										) : null}
										<Divider />
										<TextField
											label={t("tryOnMarketing.emailSubjectLabel")}
											value={settings.emailSubject}
											onChange={(value) =>
												updateSettings({ emailSubject: value })
											}
											autoComplete="off"
											disabled={saving}
										/>
										{messageFields.map((field) => (
											<BlockStack gap="200" key={field.key}>
												<TextField
													label={field.label}
													helpText={c("help")}
													value={settings[field.key]}
													onChange={(value) =>
														updateSettings({ [field.key]: value })
													}
													multiline={3}
													autoComplete="off"
													disabled={saving}
												/>
												<InlineStack gap="200" wrap>
													{placeholders.map(([key, token]) => (
														<Button
															key={key}
															size="slim"
															disabled={saving}
															onClick={() =>
																setSettings((current) => ({
																	...current,
																	[field.key]: `${
																		current[field.key] +
																		(current[field.key] &&
																		!current[field.key].endsWith(" ")
																			? " "
																			: "")
																	}{{${token}}}`,
																}))
															}
														>
															{c(key)}
														</Button>
													))}
												</InlineStack>
											</BlockStack>
										))}
										<div>
											<Button
												variant="primary"
												loading={saving}
												disabled={
													busy || settings.maxPer30d < settings.maxPer7d
												}
												onClick={() => void saveSettings()}
											>
												{t("tryOnMarketing.saveTemplates")}
											</Button>
										</div>
									</BlockStack>
								) : null}

								{activeTab === "integrations" ? (
									<BlockStack gap="500">
										{renderConnection(false)}
										<KlaviyoIntegration withStoreQuery={withStoreQuery} />
									</BlockStack>
								) : null}
							</Box>
						</Tabs>
					</Card>
				</Layout.Section>
			</Layout>

			<Modal
				open={Boolean(modal)}
				onClose={closePreview}
				title={modal?.channel === "whatsapp" ? c("waTitle") : c("emailTitle")}
				primaryAction={{
					content:
						modal?.channel === "whatsapp"
							? modalMode === "meta"
								? t("tryOnMarketing.recoverySendMeta")
								: c("openWa")
							: t("tryOnMarketing.confirmSendEmail"),
					loading: sending,
					disabled: !canConfirmSend || sending,
					onAction: () => void send(),
				}}
				secondaryActions={[
					{
						content: t("common.cancel"),
						onAction: closePreview,
						disabled: sending,
					},
				]}
			>
				<Modal.Section>
					{modal ? (
						<BlockStack gap="300">
							{modalError ? (
								<Banner tone="critical">
									<p>{modalError}</p>
								</Banner>
							) : null}
							<Text as="p" variant="bodyMd">
								<strong>{c("contact")}:</strong> {modal.item.contactMasked} ·{" "}
								<strong>{c("product")}:</strong> {modal.item.productTitle}
								{modal.item.recommendedSize &&
								modal.item.recommendedSize !== "—"
									? ` (${modal.item.recommendedSize})`
									: ""}
							</Text>
							{needsResendConfirm ? (
								<Banner tone="warning">
									<BlockStack gap="200">
										<Text as="p">
											{c("resendWarning", {
												when: formatDateTime(modal.item.lastSentAt, locale),
											})}
										</Text>
										<Checkbox
											label={c("resendConfirm")}
											checked={confirmResend}
											onChange={setConfirmResend}
										/>
									</BlockStack>
								</Banner>
							) : null}
							{modal.channel === "whatsapp" ? (
								<Select
									label={c("mode")}
									options={[
										...(metaApiReady
											? [{ label: c("modeMeta"), value: "meta" }]
											: []),
										{ label: c("modeManual"), value: "manual" },
									]}
									value={modalMode}
									onChange={(value) =>
										setModalMode(value === "meta" ? "meta" : "manual")
									}
								/>
							) : (
								<TextField
									label={t("tryOnMarketing.emailSubjectLabel")}
									value={modalSubject}
									onChange={setModalSubject}
									autoComplete="off"
								/>
							)}
							<TextField
								label={c("coupon")}
								value={modalCoupon}
								onChange={setModalCoupon}
								placeholder="VOLTA10"
								autoComplete="off"
							/>
							<TextField
								label={c("message")}
								value={modalMessage}
								onChange={setModalMessage}
								multiline={4}
								autoComplete="off"
								readOnly={modal.channel === "whatsapp" && modalMode === "meta"}
							/>
							<Text as="p" variant="bodySm" tone="subdued">
								{modal.channel === "whatsapp"
									? modalMode === "meta"
										? c("metaHelp")
										: c("manualWaHelp")
									: c("emailHelp")}
							</Text>
						</BlockStack>
					) : null}
				</Modal.Section>
			</Modal>
		</Page>
	);
}
