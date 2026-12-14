import { useCallback, useEffect, useMemo, useState } from "react";
import { authorizedFetch } from "./adminFetch";
import { brandColors, cardStyle, subtleTextStyle } from "./adminUi";
import { useI18n } from "./i18n";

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
	const [connection, setConnection] = useState<{ connected?: boolean; display_phone?: string } | null>(null);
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
			const [conn, met, campRes] = await Promise.all([
				fetchJson<{ connected?: boolean; display_phone?: string }>(withStoreQuery("/api/whatsapp/connection")),
				fetchJson<Record<string, number>>(withStoreQuery("/api/whatsapp/metrics")),
				fetchJson<{ campaigns?: CampaignRow[] }>(withStoreQuery("/api/whatsapp/campaigns")).catch(() => ({
					campaigns: [],
				})),
			]);
			setConnection(conn);
			setMetrics(met);
			setCampaigns(campRes.campaigns || []);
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
		if (!connection?.connected) {
			setShowConnectionForm(true);
		}
	}, [connection?.connected]);

	if (planLocked) {
		return (
			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<strong>{t("tryOnMarketing.title")}</strong>
				<span style={subtleTextStyle}>{t("tryOnMarketing.planLocked")}</span>
				{onUpgrade ? (
					<button type="button" className="omafit-admin-btn omafit-admin-btn--primary" onClick={onUpgrade}>
						{t("tryOnMarketing.viewPlans")}
					</button>
				) : null}
			</div>
		);
	}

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
			onNotice(t("tryOnMarketing.connectSuccess"));
			setShowConnectionForm(false);
			await load();
		} catch (error) {
			onError(error instanceof Error ? error.message : t("feedback.error"));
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
		return <div style={cardStyle}>{t("tryOnMarketing.loading")}</div>;
	}

	return (
		<div style={{ display: "grid", gap: 16 }}>
			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<strong>{t("tryOnMarketing.title")}</strong>
				<span style={subtleTextStyle}>{t("tryOnMarketing.subtitle")}</span>
				<span style={{ ...subtleTextStyle, padding: "10px 12px", borderRadius: 10, background: "rgba(0,0,0,0.04)" }}>
					{t("tryOnMarketing.introHelp")}
				</span>
			</div>

			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<strong>{t("tryOnMarketing.connectionTitle")}</strong>
				{connection?.connected ? (
					<span style={{ ...subtleTextStyle, color: "#1a7f37" }}>
						{t("tryOnMarketing.connected", { phone: connection.display_phone || "WhatsApp" })}
					</span>
				) : (
					<span style={subtleTextStyle}>{t("tryOnMarketing.connectHint")}</span>
				)}
				{connection?.connected && !showConnectionForm ? (
					<button
						type="button"
						className="omafit-admin-btn omafit-admin-btn--secondary"
						onClick={() => setShowConnectionForm(true)}
					>
						{t("tryOnMarketing.changeConnection")}
					</button>
				) : (
					<>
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
					</>
				)}
			</div>

			<div style={{ ...cardStyle, display: "grid", gap: 8 }}>
				<strong>{t("tryOnMarketing.metricsTitle")}</strong>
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
			</div>

			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<strong>{t("tryOnMarketing.newCampaignTitle")}</strong>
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
			</div>

			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<strong>{t("tryOnMarketing.campaignsTitle")}</strong>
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
			</div>
		</div>
	);
}
