import {
	STOREFRONT_CACHE_CONTROL,
	createStorefrontCache,
} from "./lib/storefront-cache.js";
import { createServer } from "http";
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "fs";
import { createHash, randomUUID } from "crypto";
import { extname, join } from "path";
import { dirname } from "path";
import { fileURLToPath } from "url";
import {
	hasGrowthPlusPlan,
	hasStylistConsultantAccess,
	isBillingActive,
} from "./lib/billing-growth-plus.js";
import { reactivateWidgetKeyForShop } from "./lib/widget-keys.js";
import {
	buildTryonStatusUpstreamPath,
	enrichJsonWidgetPublicId,
	extractNuvemshopStoreId,
	isUsableWidgetPublicId,
	shouldBackfillWidgetKeyDomainAlias,
} from "./lib/widget-public-id.js";
import { withOptionalTryonDebug } from "./lib/tryon-debug.js";
import {
	InvalidWidgetImageError,
	optimizeWidgetUploadImage,
	WIDGET_UPLOAD_CACHE_CONTROL,
} from "./lib/widget-image-optimizer.js";
import { listStoreProducts, getProductByHandle, getProductCategoryRefsByHandle, getProductCategoryRefsById } from "./lib/nuvemshop-products.js";
import { expandExcludedCategorySet } from "./lib/category-exclusion.js";
import {
	getPlanCatalogForStore,
	getPlanDefinition as resolvePlanDefinition,
	normalizePlanId,
} from "./lib/billing-plans.js";
import { calculateUsagePercentage } from "./lib/usage-percentage.js";
import {
	verifyCatalogSearchSignature,
	verifyProductByHandleSignature,
	verifySuggestionEventSignature,
} from "./lib/widget-catalog-auth.js";
import {
	searchCatalogCandidates,
	getCatalogProductByHandle,
	recordSuggestionEvent,
} from "./lib/widget-catalog-search.js";
import { upsertOmafitOrderAnalytics } from "./lib/order-analytics.js";
import {
	recordSelfBillingOverage,
	shouldUseSelfBilling,
} from "./lib/self-billing-usage.js";
import { applySelfBillingPlan } from "./lib/self-billing-plan.js";
import { getCanonicalShopKey, resolveCatalogStoreId } from "./lib/nuvemshop-shop-keys.js";
import {
	buildShopRecordLoadQueries,
	expandAnalyticsDomainCandidates,
	resolveTryonStoreContext,
	normalizeLoadedShopRecord,
} from "./lib/nuvemshop-store-records.js";
import { forwardWhatsappAdminRequest, verifyWhatsappProxyRequest } from "./lib/whatsapp-proxy.js";
import { selectWhatsappCampaignCatalogProducts } from "./lib/whatsapp-catalog-products.js";
import {
	getReengagementAdminState,
	getReengagementSettings,
	saveReengagementSettings,
	sendManualReengagement,
	sendWhatsappReengagement,
	recordReengagementUnsubscribe,
	verifyUnsubscribeToken,
} from "./lib/reengagement.js";
import { handleAutoDispatchRequest } from "./lib/reengagement-dispatch.js";
import { markNuvemshopAbandonedTryonsRecovered } from "./lib/reengagement-orders.js";
import {
	buildHomologacaoReadinessReport,
	fetchStorefrontWidgetConfig,
} from "./lib/homologacao-readiness.js";
import { handleKlaviyoAdminRequest } from "./lib/shop-klaviyo.js";
import { handleEmailCapture } from "./lib/widget-email-capture.js";
import {
	isStoreWhatsappPilotAllowed,
	isWhatsappPilotRestrictionActive,
	whatsappMarketingAccessDeniedHint,
} from "./lib/whatsapp-pilot-access.js";
import {
	isStripeConfigured,
	normalizeBillingInterval,
	planRequiresStripeCheckout,
} from "./lib/stripe-config.js";
import {
	buildStripeBillingSummary,
	resolveStoreBillingInterval,
	chargeStripeOverage,
	createStripeCheckoutSession,
	updateStripeSubscriptionPlan,
	createStripePortalSession,
	handleStripeWebhookEvent,
	verifyStripeWebhookSignature,
} from "./lib/stripe-billing.js";
import { refreshAnnualSubscriptionMonthlyUsage } from "./lib/annual-usage-reset.js";
import {
	handleNuvemshopAppUninstalled,
	handleStoreRedact,
	handleCustomerRedact,
	handleCustomerDataRequest,
} from "./lib/compliance.js";
import {
	classifyNuvemshopCompliance,
	verifyNuvemshopWebhookSignatureWithSecrets,
} from "./lib/nuvemshop-webhooks.js";
import {
	clearPrivacyExports,
	listPrivacyExportsForStore,
	savePrivacyExport,
} from "./lib/privacy-exports.js";
import { fetchOrderMetricsFromNuvemshop } from "./lib/analytics-orders.js";
import {
	buildAnalyticsSummary,
	enrichSessionsWithNuvemshopProducts,
	loadNuvemshopOrdersByProduct,
} from "./lib/analytics-summary.js";
import {
	authorizeAdminRequest,
	isAdminApiRoute,
	isCronRequestAuthorized,
	isSafeStoreHostname,
	omitCredentialFields,
	toPublicSession,
} from "./lib/admin-route-auth.js";
import {
	isStorefrontSdkWhitelisted,
	resolveStorefrontSdkEnabled,
} from "./lib/storefront-sdk-mode.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = Number(process.env.PORT || 8080);
const DIST_DIR = join(__dirname, "dist");
const DATA_DIR = join(__dirname, ".omafit-data");
const SESSIONS_FILE = join(DATA_DIR, "nuvemshop-sessions.json");
const TRYON_JOBS_FILE = join(DATA_DIR, "nuvemshop-tryon-jobs.json");
const BILLING_EVENTS_FILE = join(DATA_DIR, "nuvemshop-billing-events.json");
const WEBHOOK_AUDIT_FILE = join(DATA_DIR, "nuvemshop-webhook-audit.json");
const OAUTH_STATES_FILE = join(DATA_DIR, "nuvemshop-oauth-states.json");
const PRIVACY_EXPORTS_FILE = join(DATA_DIR, "nuvemshop-privacy-exports.json");
const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const WEBHOOK_EVENTS = [
	"app/uninstalled",
	"app/suspended",
	"app/resumed",
	"order/paid",
	"subscription/updated",
];

const MIME_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".png": "image/png",
	".jpg": "image/jpeg",
	".gif": "image/gif",
	".svg": "image/svg+xml",
	".ico": "image/x-icon",
	".webmanifest": "application/manifest+json",
};

const CSP_HEADER =
	"frame-ancestors 'self' *.mitiendanube.com:* *.lojavirtualnuvem.com.br:* cirrus.tiendanube.com:* *.tiendanube.com:* *.nuvemshop.com.br:* tn.panel.vici.la platform.twitter.com:* ct.pinterest.com:* *.pintergration.com:* bat.bing.com:* dev.visualwebsiteoptimizer.com:* *.doubleclick.net:* *.getbeamer.com:* *.myperfit.net:* *.mercadolibre.com:* *.cloudflare.com:*";

function loadEnvFiles() {
	const envCandidates = [".env.local", ".env"];
	for (const fileName of envCandidates) {
		const fullPath = join(__dirname, fileName);
		if (!existsSync(fullPath)) continue;
		const content = readFileSync(fullPath, "utf8");
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("#")) continue;
			const separatorIndex = line.indexOf("=");
			if (separatorIndex <= 0) continue;
			const key = line.slice(0, separatorIndex).trim();
			const rawValue = line.slice(separatorIndex + 1).trim();
			const value = rawValue.replace(/^['"]|['"]$/g, "");
			if (!(key in process.env)) {
				process.env[key] = value;
			}
		}
	}
}

loadEnvFiles();

function ensureDataDir() {
	mkdirSync(DATA_DIR, { recursive: true });
}

function readJsonFile(path, fallback) {
	try {
		if (!existsSync(path)) return fallback;
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (_error) {
		return fallback;
	}
}

function writeJsonFile(path, value) {
	ensureDataDir();
	writeFileSync(path, JSON.stringify(value, null, 2));
}

function readSessions() {
	return readJsonFile(SESSIONS_FILE, {});
}

function saveSessions(sessions) {
	storefrontCache.clear();
	writeJsonFile(SESSIONS_FILE, sessions);
}


function normalizeStoreUrl(storeUrl) {
	if (!storeUrl) return "";
	return String(storeUrl).replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

function normalizeSession(session) {
	if (!session) return null;
	const storeId = String(session.storeId || session.userId || session.store?.id || "").trim();
	if (!storeId) return null;
	return {
		storeId,
		accessToken: session.accessToken || session.access_token || "",
		scope: session.scope || "",
		tokenType: session.tokenType || session.token_type || "bearer",
		createdAt: session.createdAt || new Date().toISOString(),
		updatedAt: new Date().toISOString(),
		lastSyncAt: session.lastSyncAt || null,
		webhooksSyncedAt: session.webhooksSyncedAt || null,
		billingConceptCode: String(
			session.billingConceptCode || session.billing_concept_code || "",
		).trim(),
		billingServiceId: String(
			session.billingServiceId || session.billing_service_id || "",
		).trim(),
		billingNextExecution: session.billingNextExecution || session.billing_next_execution || null,
		store: session.store || null,
	};
}

function getSession(storeId) {
	const sessions = readSessions();
	return normalizeSession(sessions[String(storeId || "").trim()]);
}

async function loadNuvemshopCredential(storeId) {
	if (!storeId) return null;
	try {
		return await supabaseSelectFirst(
			`nuvemshop_credentials?store_id=eq.${encodeURIComponent(storeId)}&select=*`,
		);
	} catch (_error) {
		return null;
	}
}

async function saveNuvemshopCredential(sessionLike, storeData = {}) {
	const storeId = String(sessionLike?.storeId || storeData?.id || "").trim();
	const accessToken = String(sessionLike?.accessToken || sessionLike?.access_token || "").trim();
	if (!storeId || !accessToken) return null;
	const resolvedStoreUrl = normalizeStoreUrl(
		storeData?.original_domain ||
			storeData?.url ||
			storeData?.domain ||
			sessionLike?.store?.url ||
			"",
	);
	const payload = {
		store_id: storeId,
		access_token: accessToken,
		store_url: resolvedStoreUrl || null,
		scope: String(sessionLike?.scope || storeData?.scope || "").trim() || null,
		token_type: String(sessionLike?.tokenType || sessionLike?.token_type || "bearer").trim(),
		billing_concept_code:
			String(
				sessionLike?.billingConceptCode || sessionLike?.billing_concept_code || "",
			).trim() || null,
		billing_service_id:
			String(
				sessionLike?.billingServiceId || sessionLike?.billing_service_id || "",
			).trim() || null,
		billing_next_execution:
			sessionLike?.billingNextExecution || sessionLike?.billing_next_execution || null,
		api_url: getApiBase(),
		user_agent: `${getAppName()} (${getSupportEmail()})`,
		updated_at: new Date().toISOString(),
	};
	const existing = await loadNuvemshopCredential(storeId);
	if (existing?.id) {
		const response = await supabaseRequest(
			`nuvemshop_credentials?id=eq.${encodeURIComponent(existing.id)}&select=*`,
			{
				method: "PATCH",
				headers: {
					Prefer: "return=representation",
				},
				body: JSON.stringify(payload),
			},
		);
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			throw new Error(
				parseSupabaseError(text)?.message ||
					"Nao foi possivel atualizar as credenciais da Nuvemshop.",
			);
		}
		const rows = await response.json().catch(() => []);
		return Array.isArray(rows) ? rows[0] || null : null;
	}
	const rows = await supabaseUpsert("nuvemshop_credentials", [payload]);
	return Array.isArray(rows) ? rows[0] || null : null;
}

async function deleteNuvemshopCredential(storeId) {
	if (!storeId) return;
	try {
		await supabaseDelete(`nuvemshop_credentials?store_id=eq.${encodeURIComponent(storeId)}`);
	} catch (_error) {
		// ignore missing/unsupported delete failures
	}
}

function buildSessionFromNuvemshopCredential(storeId, credential, storeUrl = "", storeRecord = null) {
	if (!storeId || !credential?.access_token) return null;
	const resolvedStoreUrl = normalizeStoreUrl(
		storeUrl ||
			credential?.store_url ||
			storeRecord?.store_url ||
			storeRecord?.platform_store_url ||
			(storeRecord?.shop_domain?.includes(".") ? storeRecord.shop_domain : ""),
	);
	return normalizeSession({
		storeId,
		accessToken: credential.access_token,
		scope: credential.scope || "",
		tokenType: credential.token_type || "bearer",
		billingConceptCode: credential.billing_concept_code || "",
		billingServiceId: credential.billing_service_id || "",
		billingNextExecution: credential.billing_next_execution || null,
		lastSyncAt: credential.updated_at || null,
		store: {
			id: String(storeId),
			name: storeRecord?.name || "Loja Nuvemshop",
			url: resolvedStoreUrl,
			language: storeRecord?.language || "pt",
			currency: storeRecord?.currency || "BRL",
			country: storeRecord?.country || "",
		},
	});
}

function buildSessionFromStoreRecord(storeId, storeRecord) {
	if (!storeId || !storeRecord?.access_token) return null;
	return normalizeSession({
		storeId,
		accessToken: storeRecord.access_token,
		scope: storeRecord.scope || "",
		tokenType: storeRecord.token_type || "bearer",
		lastSyncAt: storeRecord.updated_at || null,
		store: {
			id: String(storeRecord.store_id || storeId),
			name: storeRecord.name || "Loja Nuvemshop",
			url: normalizeStoreUrl(
				storeRecord.store_url || storeRecord.platform_store_url || storeRecord.shop_domain || "",
			),
			language: storeRecord.language || "pt",
			currency: storeRecord.currency || "BRL",
			country: storeRecord.country || "",
		},
	});
}

function persistSession(session) {
	const normalized = normalizeSession(session);
	if (!normalized) return null;
	const sessions = readSessions();
	sessions[normalized.storeId] = normalized;
	saveSessions(sessions);
	return normalized;
}

function readTryonJobs() {
	return readJsonFile(TRYON_JOBS_FILE, {});
}

function saveTryonJobs(jobs) {
	writeJsonFile(TRYON_JOBS_FILE, jobs);
}

function rememberTryonJob(predictionId, payload) {
	if (!predictionId) return;
	const jobs = readTryonJobs();
	jobs[String(predictionId)] = {
		...(jobs[String(predictionId)] || {}),
		...payload,
		updatedAt: new Date().toISOString(),
	};
	saveTryonJobs(jobs);
}

function getTryonJob(predictionId) {
	const jobs = readTryonJobs();
	return jobs[String(predictionId)] || null;
}

function forgetTryonJob(predictionId) {
	const jobs = readTryonJobs();
	delete jobs[String(predictionId)];
	saveTryonJobs(jobs);
}

async function persistTryonJobRemote(predictionId, payload = {}) {
	const normalized = resolveTryonStoreContext({
		storeId: String(payload.storeId || "").trim(),
		shopDomain: String(payload.shopDomain || payload.storeUrl || "").trim(),
	});
	if (!normalized.storeId) return null;
	try {
		await supabaseUpsert(
			"nuvemshop_tryon_jobs",
			[
				{
					prediction_id: String(predictionId),
					store_id: normalized.storeId,
					shop_domain: normalized.shopDomain,
				},
			],
			{ onConflict: "prediction_id" },
		);
	} catch (error) {
		console.error("[tryon-job] persist remote failed:", error?.message || error);
	}
	return normalized;
}

async function loadTryonJobRemote(predictionId) {
	try {
		const row = await supabaseSelectFirst(
			`nuvemshop_tryon_jobs?prediction_id=eq.${encodeURIComponent(String(predictionId))}&select=prediction_id,store_id,shop_domain,billed_at&limit=1`,
		);
		if (!row) return null;
		return {
			storeId: String(row.store_id || "").trim(),
			shopDomain: String(row.shop_domain || "").trim(),
			storeUrl: String(row.shop_domain || "").trim(),
			billedAt: row.billed_at || null,
		};
	} catch (error) {
		console.error("[tryon-job] load remote failed:", error?.message || error);
		return null;
	}
}

async function resolveTryonJobContext(predictionId, queryStore = {}) {
	const local = getTryonJob(predictionId);
	if (local?.storeId) {
		return resolveTryonStoreContext({
			storeId: local.storeId,
			shopDomain: local.shopDomain || local.storeUrl || "",
		});
	}
	const remote = await loadTryonJobRemote(predictionId);
	if (remote?.storeId) {
		return resolveTryonStoreContext({
			storeId: remote.storeId,
			shopDomain: remote.shopDomain || "",
		});
	}
	return resolveTryonStoreContext(queryStore);
}

async function claimTryonBillingRemote(predictionId, storeContext) {
	const predictionKey = String(predictionId || "").trim();
	const storeId = String(storeContext?.storeId || "").trim();
	if (!predictionKey || !storeId) return false;
	await persistTryonJobRemote(predictionKey, storeContext).catch(() => null);
	try {
		const response = await supabaseRequest(
			`nuvemshop_tryon_jobs?prediction_id=eq.${encodeURIComponent(predictionKey)}&billed_at=is.null&select=prediction_id`,
			{
				method: "PATCH",
				headers: { Prefer: "return=representation" },
				body: JSON.stringify({ billed_at: new Date().toISOString() }),
			},
		);
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			console.error("[tryon-billing] claim failed:", response.status, text.slice(0, 200));
			return false;
		}
		const rows = await response.json().catch(() => []);
		return Array.isArray(rows) && rows.length > 0;
	} catch (error) {
		console.error("[tryon-billing] claim error:", error?.message || error);
		return false;
	}
}

async function repairSessionAnalyticsShopDomain(predictionId, storeContext) {
	const predictionKey = String(predictionId || "").trim();
	const storeId = String(storeContext?.storeId || "").trim();
	if (!predictionKey || !storeId) return;
	const shopDomain = String(
		storeContext?.shopDomain || getCanonicalShopKey(storeId),
	).trim();
	if (!shopDomain) return;
	try {
		const session = await supabaseSelectFirst(
			`tryon_sessions?fashn_prediction_id=eq.${encodeURIComponent(predictionKey)}&select=id&limit=1`,
		);
		if (!session?.id) return;
		const response = await supabaseRequest(
			`session_analytics?tryon_session_id=eq.${encodeURIComponent(session.id)}`,
			{
				method: "PATCH",
				headers: { Prefer: "return=minimal" },
				body: JSON.stringify({ shop_domain: shopDomain }),
			},
		);
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			console.warn(
				"[analytics] repair shop_domain failed:",
				response.status,
				text.slice(0, 200),
			);
		}
	} catch (error) {
		console.warn("[analytics] repair shop_domain error:", error?.message || error);
	}
}

function readBillingEvents() {
	return readJsonFile(BILLING_EVENTS_FILE, {});
}

function saveBillingEvents(events) {
	writeJsonFile(BILLING_EVENTS_FILE, events);
}

function getBillingEvent(key) {
	const events = readBillingEvents();
	return events[String(key)] || null;
}

function rememberBillingEvent(key, payload) {
	if (!key) return;
	const events = readBillingEvents();
	events[String(key)] = {
		...(events[String(key)] || {}),
		...payload,
		updatedAt: new Date().toISOString(),
	};
	saveBillingEvents(events);
}

function readWebhookAudit() {
	return readJsonFile(WEBHOOK_AUDIT_FILE, []);
}

function appendWebhookAudit(entry) {
	const current = readWebhookAudit();
	const next = Array.isArray(current) ? current : [];
	next.unshift({
		...entry,
		recordedAt: new Date().toISOString(),
	});
	writeJsonFile(WEBHOOK_AUDIT_FILE, next.slice(0, 30));
}

function deleteSession(storeId) {
	const key = String(storeId || "").trim();
	if (!key) return;
	const sessions = readSessions();
	delete sessions[key];
	saveSessions(sessions);
}

function getPublicBaseUrl(req) {
	const envUrl =
		process.env.NUVEMSHOP_APP_URL ||
		process.env.APP_URL ||
		process.env.PUBLIC_APP_URL ||
		"";
	if (envUrl) return envUrl.replace(/\/+$/, "");
	const host = req.headers.host || `localhost:${PORT}`;
	return `http://${host}`;
}

function getWidgetBaseUrl(req) {
	return `${getPublicBaseUrl(req).replace(/\/+$/, "")}/widget.html`;
}

function getSupportUrl() {
	return process.env.OMAFIT_SUPPORT_URL || "mailto:contato@omafit.co";
}

function getSupportEmail() {
	return process.env.OMAFIT_SUPPORT_EMAIL || "contato@omafit.co";
}

function getAppName() {
	return process.env.OMAFIT_APP_NAME || "Omafit";
}

function getStorefrontSdkWhitelistRaw() {
	return process.env.OMAFIT_STOREFRONT_SDK_STORE_IDS || "";
}

function isStorefrontSdkWhitelistedForStore(storeId) {
	return isStorefrontSdkWhitelisted(storeId, getStorefrontSdkWhitelistRaw());
}

function resolveStorefrontSdkEnabledForStore(theme, storeId) {
	return resolveStorefrontSdkEnabled(theme, storeId, getStorefrontSdkWhitelistRaw());
}

function getNuvemshopAppId() {
	return process.env.NUVEMSHOP_APP_ID || process.env.NUVEMSHOP_CLIENT_ID || "";
}

function getPartnerActionToken() {
	return (
		process.env.NUVEMSHOP_CLIENT_SECRET ||
		process.env.NUVEMSHOP_APP_SECRET ||
		""
	).trim();
}

function getNuvemshopSessionSecrets() {
	return [process.env.NUVEMSHOP_CLIENT_SECRET, process.env.NUVEMSHOP_APP_SECRET];
}

function getBillingConceptCodeFallback() {
	return String(process.env.NUVEMSHOP_BILLING_CONCEPT_CODE || "").trim();
}

function getBillingMode() {
	const mode = String(process.env.OMAFIT_BILLING_MODE || "self").trim().toLowerCase();
	if (["nuvemshop", "self", "auto"].includes(mode)) return mode;
	return "self";
}

function isValidNuvemshopApiHost(value) {
	try {
		const url = new URL(value);
		return /(^|\.)api\.nuvemshop\.com\.br$|(^|\.)api\.tiendanube\.com$/.test(url.hostname);
	} catch (_error) {
		return false;
	}
}

function getApiBase() {
	const candidate = (
		process.env.NUVEMSHOP_API_BASE_URL ||
		process.env.TIENDANUBE_API_BASE_URL ||
		"https://api.nuvemshop.com.br/2025-03"
	).replace(/\/+$/, "");
	return isValidNuvemshopApiHost(candidate)
		? candidate
		: "https://api.nuvemshop.com.br/2025-03";
}

function getPartnerActionBase() {
	const appId = getNuvemshopAppId();
	if (!appId) {
		throw new Error("NUVEMSHOP_APP_ID is required for billing partner actions.");
	}
	return `${getApiBase()}/apps/${encodeURIComponent(appId)}`;
}

function isValidNuvemshopHost(value) {
	try {
		const url = new URL(value);
		return /(^|\.)nuvemshop\.com\.br$|(^|\.)tiendanube\.com$/.test(url.hostname);
	} catch (_error) {
		return false;
	}
}

function getAuthorizeBase() {
	const candidate = (
		process.env.NUVEMSHOP_AUTHORIZE_BASE_URL ||
		"https://www.nuvemshop.com.br"
	).replace(/\/+$/, "");
	return isValidNuvemshopHost(candidate)
		? candidate
		: "https://www.nuvemshop.com.br";
}

function getTokenEndpoint() {
	const candidate = (
		process.env.NUVEMSHOP_TOKEN_URL ||
		"https://www.nuvemshop.com.br/apps/authorize/token"
	).replace(/\/+$/, "");
	return isValidNuvemshopHost(candidate)
		? candidate
		: "https://www.nuvemshop.com.br/apps/authorize/token";
}

function getWebhookPublicBaseUrl(req) {
	const explicit = (
		process.env.NUVEMSHOP_WEBHOOK_BASE_URL ||
		process.env.PUBLIC_WEBHOOK_URL ||
		getPublicBaseUrl(req)
	).replace(/\/+$/, "");
	if (!explicit.startsWith("https://")) return null;
	return explicit;
}

function readRequestBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}

async function readJsonBody(req) {
	const raw = await readRequestBody(req);
	if (!raw.length) return {};
	return JSON.parse(raw.toString("utf8"));
}

const storefrontCache = createStorefrontCache({
	freshTtlMs: 120_000,
	staleTtlMs: 300_000,
	maxEntries: 2000,
});

function sendJson(res, status, payload, extraHeaders = {}) {
	res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extraHeaders });
	res.end(JSON.stringify(payload));
}

function sendText(res, status, payload) {
	res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
	res.end(payload);
}

function setCommonHeaders(res) {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
	res.setHeader(
		"Access-Control-Allow-Headers",
		"Content-Type, Authorization, x-omafit-store-id, x-omafit-store-url, x-linkedstore-hmac-sha256",
	);
	res.setHeader("Content-Security-Policy", CSP_HEADER);
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

function getRequestStoreContext(reqUrl, req) {
	const storeId =
		reqUrl.searchParams.get("store_id") ||
		req.headers["x-omafit-store-id"] ||
		reqUrl.searchParams.get("user_id") ||
		"";
	const storeUrl =
		reqUrl.searchParams.get("store_url") ||
		req.headers["x-omafit-store-url"] ||
		reqUrl.searchParams.get("store_domain") ||
		"";
	return {
		storeId: String(storeId || "").trim(),
		storeUrl: normalizeStoreUrl(storeUrl),
		shopKey: getCanonicalShopKey(storeId),
	};
}

function toLocalizedValue(value, language = "pt") {
	if (value == null) return "";
	if (typeof value === "string") return value;
	if (typeof value !== "object") return String(value);
	return (
		value[language] ||
		value.pt ||
		value["pt-BR"] ||
		value.es ||
		value.en ||
		Object.values(value).find(Boolean) ||
		""
	);
}

function parseSupabaseError(text) {
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch (_error) {
		return { message: text };
	}
}

function getSupabaseConfig() {
	const url = (
		process.env.SUPABASE_URL ||
		process.env.VITE_SUPABASE_URL ||
		""
	).replace(/\/+$/, "");
	const serviceKey =
		process.env.SUPABASE_SERVICE_ROLE_KEY ||
		process.env.SUPABASE_SERVICE_KEY ||
		"";
	const anonKey =
		process.env.SUPABASE_ANON_KEY ||
		process.env.VITE_SUPABASE_ANON_KEY ||
		"";
	if (!url || (!serviceKey && !anonKey)) return null;
	return {
		url,
		key: serviceKey || anonKey,
		hasServiceRole: Boolean(serviceKey),
	};
}

async function supabaseRequest(path, options = {}) {
	const config = getSupabaseConfig();
	if (!config) {
		throw new Error("Supabase not configured");
	}
	const response = await fetch(`${config.url}/rest/v1/${path}`, {
		...options,
		headers: {
			apikey: config.key,
			Authorization: `Bearer ${config.key}`,
			"Content-Type": "application/json",
			...(options.headers || {}),
		},
	});
	return response;
}

async function supabaseFunctionRequest(path, options = {}) {
	const config = getSupabaseConfig();
	if (!config) {
		throw new Error("Supabase not configured");
	}
	const headers = {
		apikey: config.key,
		Authorization: `Bearer ${config.key}`,
		...(options.headers || {}),
	};
	if (!headers["Content-Type"] && options.body && !Buffer.isBuffer(options.body)) {
		headers["Content-Type"] = "application/json";
	}
	return fetch(`${config.url}/functions/v1/${path.replace(/^\/+/, "")}`, {
		...options,
		headers,
	});
}

async function supabaseStorageRequest(path, options = {}) {
	const config = getSupabaseConfig();
	if (!config) {
		throw new Error("Supabase not configured");
	}
	const normalizedPath = String(path || "").replace(/^\/+/, "");
	const headers = {
		apikey: config.key,
		Authorization: `Bearer ${config.key}`,
		...(options.headers || {}),
	};
	return fetch(`${config.url}/storage/v1/${normalizedPath}`, {
		...options,
		headers,
	});
}

async function ensureStorageBucket(bucketId) {
	const bucket = String(bucketId || "").trim();
	if (!bucket) throw new Error("bucket id is required");
	const getResponse = await supabaseStorageRequest(`bucket/${encodeURIComponent(bucket)}`, {
		method: "GET",
	});
	if (getResponse.ok) return true;
	const getBody = await getResponse.text().catch(() => "");
	const getErrorMessage = String(parseSupabaseError(getBody)?.message || "").toLowerCase();
	const missingBucket =
		getResponse.status === 404 ||
		getErrorMessage.includes("bucket not found") ||
		getErrorMessage.includes("not found");
	if (!missingBucket) {
		throw new Error(
			parseSupabaseError(getBody)?.message ||
				`Nao foi possivel verificar bucket de logos (status ${getResponse.status}).`,
		);
	}
	const createResponse = await supabaseStorageRequest("bucket", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			id: bucket,
			name: bucket,
			public: true,
			file_size_limit: "5242880",
			allowed_mime_types: ["image/png", "image/jpeg", "image/webp", "image/svg+xml"],
		}),
	});
	if (!createResponse.ok) {
		const text = await createResponse.text().catch(() => "");
		throw new Error(parseSupabaseError(text)?.message || "Nao foi possivel criar bucket de logos.");
	}
	return true;
}

async function supabaseSelectFirst(path) {
	const response = await supabaseRequest(path, { method: "GET" });
	if (!response.ok) return null;
	const rows = await response.json().catch(() => []);
	return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function supabaseSelectAll(path) {
	const response = await supabaseRequest(path, { method: "GET" });
	if (!response.ok) return [];
	const rows = await response.json().catch(() => []);
	return Array.isArray(rows) ? rows : [];
}

async function supabaseRpc(functionName, payload = {}) {
	const response = await supabaseRequest(`rpc/${functionName}`, {
		method: "POST",
		body: JSON.stringify(payload),
	});
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		throw new Error(parseSupabaseError(text)?.message || `RPC ${functionName} failed`);
	}
	return response.json().catch(() => null);
}

async function supabaseUpsert(table, payload, options = {}) {
	const tableName = String(table || "").trim();
	const onConflict = String(options?.onConflict || "").trim();
	const endpoint = onConflict
		? `${tableName}${tableName.includes("?") ? "&" : "?"}on_conflict=${encodeURIComponent(onConflict)}`
		: tableName;
	const response = await supabaseRequest(endpoint, {
		method: "POST",
		headers: {
			Prefer: "resolution=merge-duplicates,return=representation",
		},
		body: JSON.stringify(payload),
	});
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		throw new Error(parseSupabaseError(text)?.message || `Supabase upsert failed for ${table}`);
	}
	return response.json().catch(() => []);
}

async function supabaseDelete(path) {
	const response = await supabaseRequest(path, { method: "DELETE" });
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		throw new Error(parseSupabaseError(text)?.message || "Supabase delete failed");
	}
	return true;
}

const DEFAULT_USD_BRL_RATE = Number(
	process.env.USD_TO_BRL_RATE || process.env.NUVEMSHOP_BILLING_USD_BRL_RATE || 5.7,
);
let usdBrlRateCache = {
	value: Number.isFinite(DEFAULT_USD_BRL_RATE) && DEFAULT_USD_BRL_RATE > 0 ? DEFAULT_USD_BRL_RATE : 5.7,
	expiresAt: 0,
};

async function resolveUsdToBrlRate() {
	const envRate = Number(
		process.env.USD_TO_BRL_RATE || process.env.NUVEMSHOP_BILLING_USD_BRL_RATE || "",
	);
	if (Number.isFinite(envRate) && envRate > 0) {
		return envRate;
	}
	if (usdBrlRateCache.expiresAt > Date.now()) {
		return usdBrlRateCache.value;
	}
	const candidates = [
		"https://economia.awesomeapi.com.br/json/last/USD-BRL",
		"https://open.er-api.com/v6/latest/USD",
	];
	for (const url of candidates) {
		try {
			const response = await fetch(url);
			if (!response.ok) continue;
			const json = await response.json().catch(() => null);
			const value =
				Number(json?.USDBRL?.bid) ||
				Number(json?.rates?.BRL) ||
				0;
			if (Number.isFinite(value) && value > 0) {
				usdBrlRateCache = {
					value,
					expiresAt: Date.now() + 1000 * 60 * 60 * 12,
				};
				return value;
			}
		} catch (_error) {
			// try next source
		}
	}
	return usdBrlRateCache.value;
}

function convertUsdToBrl(value, rate = usdBrlRateCache.value) {
	return Number((Number(value || 0) * Number(rate || 1)).toFixed(2));
}

function getPlanCatalog(currentPlanId = "ondemand") {
	return getPlanCatalogForStore(currentPlanId, usdBrlRateCache.value);
}

function getPlanDefinition(planId) {
	return resolvePlanDefinition(planId, usdBrlRateCache.value);
}

async function nuvemshopPartnerActionRequest(path, options = {}) {
	const token = getPartnerActionToken();
	if (!token) {
		throw new Error("NUVEMSHOP_CLIENT_SECRET is required for Nuvemshop billing API.");
	}
	const response = await fetch(`${getPartnerActionBase()}${path}`, {
		...options,
		headers: {
			Authorization: `Bearer ${token}`,
			"User-Agent": `${getAppName()} (${getSupportEmail()})`,
			"Content-Type": "application/json; charset=utf-8",
			...(options.headers || {}),
		},
	});
	return response;
}

async function ensureNuvemshopBillingPlan(planId) {
	const planDef = getPlanDefinition(planId);
	const externalReference = `omafit-${planDef.id}-brl`;
	const body = {
		code: "BRL",
		external_reference: externalReference,
		description: planDef.description,
	};
	const patchResponse = await nuvemshopPartnerActionRequest(
		`/plans/${encodeURIComponent(externalReference)}`,
		{
			method: "PATCH",
			body: JSON.stringify(body),
		},
	);
	if (patchResponse.ok) {
		return {
			ok: true,
			externalReference,
			plan: await patchResponse.json().catch(() => body),
		};
	}
	if (patchResponse.status !== 404) {
		const text = await patchResponse.text().catch(() => "");
		throw new Error(
			parseSupabaseError(text)?.message || "Nao foi possivel atualizar o plano na Billing API.",
		);
	}
	const createResponse = await nuvemshopPartnerActionRequest("/plans", {
		method: "POST",
		body: JSON.stringify(body),
	});
	if (!createResponse.ok) {
		const text = await createResponse.text().catch(() => "");
		throw new Error(
			parseSupabaseError(text)?.message || "Nao foi possivel criar o plano na Billing API.",
		);
	}
	return {
		ok: true,
		externalReference,
		plan: await createResponse.json().catch(() => body),
	};
}

function resolveBillingIdentifiers(storeId) {
	const session = getSession(storeId);
	return {
		conceptCode:
			String(session?.billingConceptCode || getBillingConceptCodeFallback() || "").trim(),
		serviceId:
			String(session?.billingServiceId || getNuvemshopAppId() || "").trim(),
	};
}

async function discoverBillingIdentifiers(storeId, storeUrl = "", storeRecord = null) {
	const session = await resolveSession(storeId, storeUrl);
	const sourceRecord = storeRecord || (await loadLegacyShopRecord(storeId, storeUrl));
	const serviceId = String(
		session?.billingServiceId || getNuvemshopAppId() || sourceRecord?.service_id || "",
	).trim();
	const rawCandidates = [
		session?.billingConceptCode,
		getBillingConceptCodeFallback(),
		sourceRecord?.billing_concept_code,
		sourceRecord?.public_id,
		sourceRecord?.shop_domain,
	];
	const candidates = Array.from(
		new Set(
			rawCandidates
				.map((value) => String(value || "").trim())
				.filter(Boolean),
		),
	);
	const attempts = [];
	if (!serviceId || candidates.length === 0) {
		return {
			conceptCode: "",
			serviceId,
			candidateCount: candidates.length,
			attempts,
		};
	}
	for (const candidate of candidates) {
		try {
			const subscription = await getNuvemshopSubscription(candidate, serviceId);
			if (subscription?.concept_code) {
				const persisted = persistSession({
					...(session || { storeId }),
					billingConceptCode: String(subscription.concept_code || candidate),
					billingServiceId: serviceId,
					billingNextExecution: subscription?.next_execution || null,
				});
				await saveNuvemshopCredential(persisted || { storeId }).catch(() => null);
				attempts.push({ candidate, serviceId, ok: true });
				return {
					conceptCode: String(subscription.concept_code || candidate),
					serviceId,
					candidateCount: candidates.length,
					attempts,
				};
			}
			attempts.push({
				candidate,
				serviceId,
				ok: false,
				reason: "subscription_missing_concept",
			});
		} catch (error) {
			attempts.push({
				candidate,
				serviceId,
				ok: false,
				reason: String(error?.message || "subscription_lookup_failed"),
			});
		}
	}
	return {
		conceptCode: "",
		serviceId,
		candidateCount: candidates.length,
		attempts,
	};
}

async function getNuvemshopSubscription(conceptCode, serviceId) {
	const response = await nuvemshopPartnerActionRequest(
		`/concepts/${encodeURIComponent(conceptCode)}/services/${encodeURIComponent(serviceId)}/subscriptions`,
		{ method: "GET" },
	);
	const text = await response.text().catch(() => "");
	if (!response.ok) {
		throw new Error(parseSupabaseError(text)?.message || "Nao foi possivel consultar a assinatura.");
	}
	return text ? JSON.parse(text) : {};
}

async function patchNuvemshopSubscription({
	conceptCode,
	serviceId,
	planId,
	amountValue,
	amountCurrency,
}) {
	const response = await nuvemshopPartnerActionRequest(
		`/concepts/${encodeURIComponent(conceptCode)}/services/${encodeURIComponent(serviceId)}/subscriptions`,
		{
			method: "PATCH",
			body: JSON.stringify({
				amount_currency: amountCurrency,
				amount_value: amountValue,
				plan_external_id: `omafit-${normalizePlanId(planId)}-brl`,
			}),
		},
	);
	const text = await response.text().catch(() => "");
	if (!response.ok) {
		throw new Error(parseSupabaseError(text)?.message || "Nao foi possivel atualizar a assinatura.");
	}
	return text ? JSON.parse(text) : {};
}

async function createNuvemshopCharge({
	serviceId,
	conceptCode,
	externalReference,
	description,
	fromDate,
	toDate,
	amountValue,
	amountCurrency,
}) {
	const response = await nuvemshopPartnerActionRequest(
		`/services/${encodeURIComponent(serviceId)}/charges`,
		{
			method: "POST",
			body: JSON.stringify({
				external_reference: externalReference,
				description,
				from_date: fromDate,
				to_date: toDate,
				amount_value: amountValue,
				amount_currency: amountCurrency,
				concept_code: conceptCode,
			}),
		},
	);
	const text = await response.text().catch(() => "");
	if (!response.ok) {
		throw new Error(parseSupabaseError(text)?.message || "Nao foi possivel criar a cobranca extra.");
	}
	return text ? JSON.parse(text) : {};
}

function getCurrentBillingWindow(shopRecord, subscription = null) {
	const start = new Date(shopRecord?.billing_cycle_start || Date.now());
	const nextExecution = new Date(
		subscription?.next_execution || shopRecord?.billing_cycle_end || Date.now() + 30 * 24 * 60 * 60 * 1000,
	);
	return {
		fromDate: start.toISOString().slice(0, 10),
		toDate: nextExecution.toISOString().slice(0, 10),
		nextExecution: nextExecution.toISOString(),
	};
}

async function syncBillingStateFromSubscription(storeId, storeUrl, subscription, planOverride = "") {
	if (!storeId || !subscription) return null;
	const planId = normalizePlanId(
		planOverride || subscription?.plan?.external_reference || subscription?.plan?.id || "ondemand",
	);
	const planDef = getPlanDefinition(planId);
	const amountValue = Number(subscription?.amount_value ?? planDef.monthlyPrice) || planDef.monthlyPrice;
	const amountCurrency = String(subscription?.amount_currency || "BRL").toUpperCase();
	const session = await resolveSession(storeId, storeUrl);
	return upsertStoreRecord(session || { storeId }, {
		id: storeId,
		url: storeUrl,
		plan: planDef.id,
		billing_status: "active",
		images_included: planDef.imagesIncluded,
		price_per_extra_image: planDef.pricePerExtraImage,
		currency: amountCurrency,
		billing_cycle_start: new Date().toISOString(),
		billing_cycle_end: subscription?.next_execution || null,
		subscription_amount_value: amountValue,
	});
}

function calculateExtraUnitsForCompletedTryon(previousRecord, nextRecord, planDef) {
	const planId = normalizePlanId(nextRecord?.plan || previousRecord?.plan || planDef.id);
	if (planId === "ondemand") {
		const previousExtra = Number(previousRecord?.images_used_month || 0) || 0;
		const nextExtra = Number(nextRecord?.images_used_month || 0) || 0;
		return Math.max(0, nextExtra - previousExtra);
	}
	const previousUsed = Number(previousRecord?.images_used_month || 0) || 0;
	const nextUsed = Number(nextRecord?.images_used_month || 0) || 0;
	return Math.max(
		0,
		nextUsed - Math.max(planDef.imagesIncluded, previousUsed),
	);
}

async function recordCompletedTryonUsage(storeId, storeUrl, predictionId) {
	if (!storeId) return { ok: false, reason: "missing_store_id" };
	const eventKey = `tryon:${predictionId}`;
	if (getBillingEvent(eventKey)) {
		return { ok: true, alreadyProcessed: true };
	}

	const rate = await resolveUsdToBrlRate();
	usdBrlRateCache = {
		value: rate,
		expiresAt: Date.now() + 1000 * 60 * 60 * 12,
	};
	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl);
	const planDef = getPlanDefinition(shopRecord?.plan || "ondemand");
	const updatedRecord = await upsertStoreRecord(await resolveSession(storeId, storeUrl) || { storeId }, {
		...(shopRecord || {}),
		id: storeId,
		url: storeUrl || shopRecord?.store_url || "",
		plan: planDef.id,
		currency: "BRL",
		free_images_used:
			planDef.id === "ondemand"
				? Math.min(50, (Number(shopRecord?.free_images_used || 0) || 0) + 1)
				: Number(shopRecord?.free_images_used || 0) || 0,
		images_used_month:
			planDef.id === "ondemand"
				? Math.max(0, (Number(shopRecord?.free_images_used || 0) || 0) + 1 - 50) +
					(Number(shopRecord?.images_used_month || 0) || 0)
				: (Number(shopRecord?.images_used_month || 0) || 0) + 1,
		price_per_extra_image: convertUsdToBrl(planDef.usdPricePerExtraImage || 0, rate),
	});

	const extraUnits = calculateExtraUnitsForCompletedTryon(
		shopRecord || {},
		updatedRecord || shopRecord || {},
		planDef,
	);
	const identifiers = resolveBillingIdentifiers(storeId);
	const billingMode = getBillingMode();
	const useSelfBilling = shouldUseSelfBilling(billingMode, identifiers.conceptCode);
	let charge = null;
	let selfBillingCharge = null;

	let stripeOverageCharge = null;
	if (extraUnits > 0 && useSelfBilling) {
		selfBillingCharge = await recordSelfBillingOverage({
			storeId,
			storeUrl,
			shopRecord: updatedRecord || shopRecord || {},
			extraUnits,
			pricePerExtra: Number(updatedRecord?.price_per_extra_image || planDef.pricePerExtraImage) || 0,
			currency: "BRL",
			predictionId,
			supabaseRequest,
			getCanonicalShopKey,
			normalizeStoreUrl,
		});
		const billingRecord = selfBillingCharge?.shopRecord || updatedRecord || shopRecord || {};
		if (
			selfBillingCharge?.ok &&
			String(billingRecord?.billing_mode || "") === "stripe" &&
			billingRecord?.stripe_customer_id &&
			isStripeConfigured()
		) {
			const overageAmount = Number(selfBillingCharge.amount || 0);
			const overageAmountUsd = Number(
				((planDef.usdPricePerExtraImage || 0) * extraUnits).toFixed(2),
			);
			stripeOverageCharge = await chargeStripeOverage({
				storeId,
				shopRecord: billingRecord,
				amountBrl: overageAmount,
				amountUsd: overageAmountUsd,
				units: extraUnits,
				description:
					extraUnits === 1
						? "Sessao extra de try-on Omafit"
						: `${extraUnits} sessoes extras de try-on Omafit`,
				predictionId,
				chargeId: selfBillingCharge?.chargeRow?.id ?? null,
				supabaseRequest,
			});
		}
	} else if (extraUnits > 0 && identifiers.conceptCode && identifiers.serviceId) {
		const subscription = await getNuvemshopSubscription(
			identifiers.conceptCode,
			identifiers.serviceId,
		).catch(() => null);
		const billingWindow = getCurrentBillingWindow(updatedRecord || shopRecord || {}, subscription);
		charge = await createNuvemshopCharge({
			serviceId: identifiers.serviceId,
			conceptCode: identifiers.conceptCode,
			externalReference: `omafit-${predictionId}`,
			description:
				extraUnits === 1
					? "Sessao extra de try-on Omafit"
					: `${extraUnits} sessoes extras de try-on Omafit`,
			fromDate: billingWindow.fromDate,
			toDate: billingWindow.toDate,
			amountValue: Number(
				(convertUsdToBrl(planDef.usdPricePerExtraImage || 0, rate) * extraUnits).toFixed(2),
			),
			amountCurrency: "BRL",
		}).catch((error) => ({
			error: error?.message || "charge_failed",
		}));
	}

	rememberBillingEvent(eventKey, {
		storeId,
		predictionId,
		charged: Boolean(
			(charge && !charge.error) ||
				(stripeOverageCharge && stripeOverageCharge.ok) ||
				(selfBillingCharge && selfBillingCharge.ok),
		),
		billingMode: useSelfBilling
			? String((updatedRecord || shopRecord)?.billing_mode || "self")
			: "nuvemshop",
		charge,
		selfBillingCharge,
		stripeOverageCharge,
	});

	return {
		ok: true,
		charged: Boolean((charge && !charge.error) || (selfBillingCharge && selfBillingCharge.ok)),
		charge,
		selfBillingCharge,
		record: updatedRecord,
	};
}

async function loadLegacyShopRecord(storeId, storeUrl = "") {
	for (const candidate of buildShopRecordLoadQueries(storeId, storeUrl)) {
		try {
			const row = await supabaseSelectFirst(candidate);
			const normalized = normalizeLoadedShopRecord(row, storeId);
			if (normalized) {
				// Assinaturas anuais: vira a cota mensal quando muda o mes do ciclo.
				return await refreshAnnualSubscriptionMonthlyUsage({
					storeId: String(normalized.store_id || storeId || ""),
					shopRecord: normalized,
					supabaseRequest,
				}).catch(() => normalized);
			}
		} catch (_error) {
			// keep trying compatible tables
		}
	}
	return null;
}

async function ensureShopifyCompatShop(storeId, storeUrl = "", shopRecord = null) {
	const normalizedDomain = normalizeStoreUrl(storeUrl);
	if (!storeId || !normalizedDomain) return null;
	const sourceRecord = shopRecord || (await loadLegacyShopRecord(storeId, storeUrl));
	const currentPlan = String(sourceRecord?.plan || "free").toLowerCase();
	const planDef = getPlanDefinition(currentPlan);
	const now = new Date();
	const cycleEnd = new Date(now);
	cycleEnd.setDate(cycleEnd.getDate() + 30);
	const payload = {
		shop_domain: normalizedDomain,
		plan: currentPlan,
		images_included: Number(sourceRecord?.images_included ?? planDef.imagesIncluded ?? 50),
		price_per_extra_image: Number(
			sourceRecord?.price_per_extra_image ?? planDef.pricePerExtraImage ?? 0.18,
		),
		currency: String(sourceRecord?.currency || planDef.currency || "BRL"),
		billing_status: String(sourceRecord?.billing_status || "active").toLowerCase(),
		billing_cycle_start: sourceRecord?.billing_cycle_start || now.toISOString(),
		billing_cycle_end: sourceRecord?.billing_cycle_end || cycleEnd.toISOString(),
		images_used_month: Number(sourceRecord?.images_used_month ?? 0),
		last_billed_images: Number(sourceRecord?.last_billed_images ?? 0),
		updated_at: now.toISOString(),
	};
	const response = await supabaseRequest(
		"shopify_shops?on_conflict=shop_domain&select=shop_domain,billing_status,plan,billing_cycle_end",
		{
			method: "POST",
			headers: {
				Prefer: "resolution=merge-duplicates,return=representation",
			},
			body: JSON.stringify([payload]),
		},
	);
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		throw new Error(parseSupabaseError(text)?.message || "Nao foi possivel sincronizar billing compatível.");
	}
	const rows = await response.json().catch(() => []);
	return Array.isArray(rows) ? rows[0] || null : null;
}

async function upsertStoreRecord(session, storeData = {}) {
	const storeId = String(session?.storeId || storeData?.id || "").trim();
	if (!storeId) return null;
	const shopKey = getCanonicalShopKey(storeId);
	const normalizedDomain = normalizeStoreUrl(
		storeData.original_domain || storeData.url || storeData.domain || session?.store?.url || "",
	);
	const currentPlan = String(storeData.plan || storeData.billing_plan || "ondemand").toLowerCase();
	const planDef = getPlanDefinition(currentPlan);
	const isOnDemandStylePlan = ["ondemand", "basic", "starter", "free"].includes(currentPlan);
	const nuvemshopTotalImagesUsed = isOnDemandStylePlan
		? Math.min(50, Number(storeData.free_images_used || 0) || 0) +
			(Number(storeData.images_used_month || 0) || 0)
		: Number(storeData.images_used_month || 0) || 0;
	const baseRecord = {
		store_id: storeId,
		shop_key: shopKey,
		store_url: normalizedDomain,
		platform: "nuvemshop",
		platform_store_id: storeId,
		platform_store_url: normalizedDomain,
		access_token: session?.accessToken || "",
		scope: session?.scope || "",
		name: toLocalizedValue(storeData.name, storeData.admin_language || storeData.main_language || "pt"),
		email: storeData.email || storeData.contact_email || null,
		currency: storeData.main_currency || storeData.currency || planDef.currency,
		language: storeData.admin_language || storeData.main_language || storeData.language || "pt",
		plan: currentPlan,
		billing_status: storeData.billing_status || "active",
		images_included:
			Number(storeData.images_included ?? planDef.imagesIncluded) || planDef.imagesIncluded,
		images_used_month: Number(storeData.images_used_month || 0) || 0,
		free_images_used: Number(storeData.free_images_used || 0) || 0,
		price_per_extra_image:
			Number(storeData.price_per_extra_image ?? planDef.pricePerExtraImage) ||
			planDef.pricePerExtraImage,
		updated_at: new Date().toISOString(),
	};

	const storeName = toLocalizedValue(
		storeData.name,
		storeData.admin_language || storeData.main_language || "pt",
	);
	const attempts = [
		{
			table: "nuvemshop_stores",
			onConflict: "store_id",
			payload: [
				{
					store_id: Number(storeId),
					store_name: storeName || session?.store?.name || "Loja Nuvemshop",
					store_url: normalizedDomain,
					plan: baseRecord.plan,
					billing_status: baseRecord.billing_status,
					images_included: baseRecord.images_included,
					images_used_month: nuvemshopTotalImagesUsed,
					currency: baseRecord.currency,
					is_active: storeData.is_active !== false,
					installed_at: storeData.installed_at || session?.createdAt || baseRecord.updated_at,
					updated_at: baseRecord.updated_at,
				},
			],
		},
		{
			table: "shopify_shops",
			onConflict: "shop_domain",
			payload: [
				{
					shop_domain: shopKey,
					plan: baseRecord.plan,
					billing_status: baseRecord.billing_status,
					images_included: baseRecord.images_included,
					images_used_month: baseRecord.images_used_month,
					free_images_used: baseRecord.free_images_used,
					price_per_extra_image: baseRecord.price_per_extra_image,
					currency: baseRecord.currency,
					platform: "nuvemshop",
					billing_mode: String(storeData.billing_mode || getBillingMode()),
					pending_overage_amount: Number(storeData.pending_overage_amount || 0) || 0,
					pending_overage_units: Number(storeData.pending_overage_units || 0) || 0,
					stripe_customer_id: storeData.stripe_customer_id || null,
					stripe_subscription_id: storeData.stripe_subscription_id || null,
					stripe_payment_status: storeData.stripe_payment_status || null,
					updated_at: baseRecord.updated_at,
				},
			],
		},
	];

	for (const attempt of attempts) {
		try {
			const rows = await supabaseUpsert(attempt.table, attempt.payload, {
				onConflict: attempt.onConflict,
			});
			const normalized = normalizeLoadedShopRecord(
				Array.isArray(rows) ? rows[0] : null,
				storeId,
			);
			if (normalized) return normalized;
		} catch (_error) {
			// try next compatible table
		}
	}
	return null;
}

function buildAuthUrl(state) {
	const appId = getNuvemshopAppId();
	if (!appId) return "";
	const url = new URL(`${getAuthorizeBase()}/apps/${appId}/authorize`);
	if (state) url.searchParams.set("state", state);
	return url.toString();
}

function readOAuthStates() {
	return readJsonFile(OAUTH_STATES_FILE, {});
}

function saveOAuthStates(states) {
	writeJsonFile(OAUTH_STATES_FILE, states);
}

function pruneOAuthStates(states) {
	const now = Date.now();
	const next = {};
	for (const [key, value] of Object.entries(states || {})) {
		if (now - Number(value?.createdAt || 0) < OAUTH_STATE_TTL_MS) {
			next[key] = value;
		}
	}
	return next;
}

function issueOAuthState() {
	const state = randomUUID();
	const states = pruneOAuthStates(readOAuthStates());
	states[state] = { createdAt: Date.now() };
	saveOAuthStates(states);
	return state;
}

function validateOAuthState(state) {
	const normalized = String(state || "").trim();
	if (!normalized) {
		return { ok: false, reason: "missing" };
	}
	const states = pruneOAuthStates(readOAuthStates());
	if (!states[normalized]) {
		return { ok: false, reason: "invalid_or_expired" };
	}
	delete states[normalized];
	saveOAuthStates(states);
	return { ok: true };
}

function createOAuthAuthorizeUrl() {
	return buildAuthUrl(issueOAuthState());
}

async function exchangeCodeForToken(code) {
	const clientId = process.env.NUVEMSHOP_APP_ID || process.env.NUVEMSHOP_CLIENT_ID || "";
	const clientSecret =
		process.env.NUVEMSHOP_CLIENT_SECRET ||
		process.env.NUVEMSHOP_APP_SECRET ||
		"";
	if (!clientId || !clientSecret) {
		throw new Error("NUVEMSHOP_APP_ID and NUVEMSHOP_CLIENT_SECRET are required");
	}
	const response = await fetch(getTokenEndpoint(), {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			client_id: clientId,
			client_secret: clientSecret,
			grant_type: "authorization_code",
			code,
		}),
	});
	const text = await response.text();
	if (!response.ok) {
		throw new Error(parseSupabaseError(text)?.message || "OAuth token exchange failed");
	}
	return JSON.parse(text);
}

async function nuvemshopApi(session, path, options = {}) {
	if (!session?.accessToken || !session?.storeId) {
		throw new Error("Store not authenticated with Nuvemshop");
	}
	const normalizedPath = String(path || "").startsWith("/") ? path : `/${path}`;
	const response = await fetch(`${getApiBase()}/${session.storeId}${normalizedPath}`, {
		...options,
		headers: {
			Authentication: `bearer ${session.accessToken}`,
			"User-Agent": `${getAppName()} (${getSupportEmail()})`,
			"Content-Type": "application/json; charset=utf-8",
			...(options.headers || {}),
		},
	});
	return response;
}

async function fetchStoreInfo(session) {
	const response = await nuvemshopApi(session, "/store", { method: "GET" });
	const text = await response.text();
	if (!response.ok) {
		const details = parseSupabaseError(text);
		const error = new Error(details?.message || "Could not fetch store info");
		Object.assign(error, {
			status: response.status,
			url: response.url,
			body: text,
		});
		throw error;
	}
	return JSON.parse(text);
}

async function listCategories(session) {
	const storeLanguage = session?.store?.language || "pt";
	const categories = [];
	for (let page = 1; page <= 10; page += 1) {
		const response = await nuvemshopApi(
			session,
			`/categories?fields=id,name,handle,parent,subcategories&per_page=200&page=${page}`,
			{ method: "GET" },
		);
		const text = await response.text();
		if (!response.ok) {
			if (page === 1) {
				throw new Error(parseSupabaseError(text)?.message || "Could not fetch categories");
			}
			break;
		}
		const rows = JSON.parse(text);
		if (!Array.isArray(rows) || rows.length === 0) break;
		for (const row of rows) {
			categories.push({
				id: row.id,
				handle: toLocalizedValue(row.handle, storeLanguage) || String(row.id),
				title: toLocalizedValue(row.name, storeLanguage) || `Categoria ${row.id}`,
				name: toLocalizedValue(row.name, storeLanguage) || "",
				parent: row.parent ?? null,
				subcategories: Array.isArray(row.subcategories) ? row.subcategories : [],
			});
		}
		if (rows.length < 200) break;
	}
	return categories;
}

function hasOrdersScope(scopeValue = "") {
	const scopes = String(scopeValue || "")
		.split(",")
		.map((item) => item.trim().toLowerCase())
		.filter(Boolean);
	return scopes.some((scope) => scope === "read_orders" || scope === "write_orders");
}

async function ensureWebhooks(session, req) {
	const webhookBase = getWebhookPublicBaseUrl(req);
	if (!webhookBase) {
		return { skipped: true, reason: "Configure NUVEMSHOP_WEBHOOK_BASE_URL with HTTPS" };
	}
	const oauthScope = String(session?.scope || "");
	const ordersScopeGranted = hasOrdersScope(oauthScope);
	let existing = [];
	try {
		const listResponse = await nuvemshopApi(session, "/webhooks?per_page=200&page=1", {
			method: "GET",
		});
		existing = listResponse.ok ? await listResponse.json().catch(() => []) : [];
	} catch (_error) {
		existing = [];
	}
	const results = [];
	for (const event of WEBHOOK_EVENTS) {
		const url = `${webhookBase}/api/webhooks/nuvemshop`;
		const existingForEvent = Array.isArray(existing)
			? existing.find((item) => item?.event === event)
			: null;
		if (existingForEvent?.url === url) {
			results.push({ event, status: "existing" });
			continue;
		}
		if (existingForEvent?.url && existingForEvent.url !== url) {
			results.push({
				event,
				status: "conflict",
				existingUrl: String(existingForEvent.url),
			});
			continue;
		}
		if (event === "order/paid" && !ordersScopeGranted) {
			results.push({
				event,
				status: "failed",
				error: "missing_read_orders_scope",
			});
			continue;
		}
		const createResponse = await nuvemshopApi(session, "/webhooks", {
			method: "POST",
			body: JSON.stringify({ event, url }),
		});
		if (createResponse.ok) {
			results.push({ event, status: "created" });
			continue;
		}
		const errorText = await createResponse.text().catch(() => "");
		const parsedError = parseSupabaseError(errorText);
		results.push({
			event,
			status: "failed",
			httpStatus: createResponse.status,
			error: parsedError?.message || errorText || "webhook_create_failed",
		});
	}
	const updated = persistSession({
		...session,
		webhooksSyncedAt: new Date().toISOString(),
	});
	return {
		skipped: false,
		results,
		session: updated,
		oauthScope,
		hasOrdersScope: ordersScopeGranted,
	};
}

function verifyWebhookSignature(rawBody, signature) {
	return verifyNuvemshopWebhookSignatureWithSecrets(
		rawBody,
		signature,
		getNuvemshopSessionSecrets(),
	);
}

async function persistCustomerDataRequest(storeId, payload, result) {
	const entry = {
		requestId: String(payload?.data_request?.id || ""),
		customerId: String(payload?.customer?.id || payload?.customer_id || ""),
		createdAt: new Date().toISOString(),
		sessions: Array.isArray(result?.data?.sessions) ? result.data.sessions : [],
		measurements: Array.isArray(result?.data?.measurements) ? result.data.measurements : [],
	};
	savePrivacyExport(PRIVACY_EXPORTS_FILE, storeId, entry);
	await supabaseRequest("nuvemshop_privacy_exports", {
		method: "POST",
		headers: { Prefer: "return=minimal" },
		body: JSON.stringify([
			{
				store_id: String(storeId),
				request_id: entry.requestId || null,
				customer_id: entry.customerId || null,
				sessions: entry.sessions,
				measurements: entry.measurements,
				created_at: entry.createdAt,
			},
		]),
	}).catch(() => null);
	return entry;
}

async function loadPrivacyDataRequests(storeId) {
	if (!storeId) return [];
	try {
		const rows = await supabaseSelectAll(
			`nuvemshop_privacy_exports?store_id=eq.${encodeURIComponent(storeId)}&select=request_id,customer_id,sessions,measurements,created_at&order=created_at.desc&limit=5`,
		);
		if (Array.isArray(rows) && rows.length) {
			return rows.map((row) => ({
				requestId: String(row.request_id || ""),
				customerId: String(row.customer_id || ""),
				createdAt: row.created_at || null,
				sessions: Array.isArray(row.sessions) ? row.sessions : [],
				measurements: Array.isArray(row.measurements) ? row.measurements : [],
			}));
		}
	} catch (_error) {
		// A tabela passa a existir depois da migration de privacidade.
	}
	return listPrivacyExportsForStore(PRIVACY_EXPORTS_FILE, storeId);
}

function buildWidgetUrl(baseUrl, state, config) {
	const url = new URL(baseUrl);
	url.searchParams.set("platform", "nuvemshop");
	url.searchParams.set("store_id", String(state.store.id || ""));
	url.searchParams.set("store_domain", state.store.domain || "");
	url.searchParams.set("currency", state.store.currency || "BRL");
	if (state.product.id) url.searchParams.set("product_id", String(state.product.id));
	if (state.product.variantId) url.searchParams.set("variant_id", String(state.product.variantId));
	if (state.product.name) url.searchParams.set("product_name", state.product.name);
	if (state.product.handle) url.searchParams.set("product_handle", state.product.handle);
	if (config.primaryColor) url.searchParams.set("primary_color", config.primaryColor);
	if (config.logoUrl) url.searchParams.set("store_logo", config.logoUrl);
	return url.toString();
}

async function getWidgetConfig(storeId) {
	if (!storeId) return null;
	const shopKey = getCanonicalShopKey(storeId);
	try {
		return await supabaseSelectFirst(
			`widget_configurations?shop_domain=eq.${encodeURIComponent(shopKey)}&select=*`,
		);
	} catch (_error) {
		return null;
	}
}

async function findWidgetKeyByShopDomain(shopDomain) {
	if (!shopDomain) return null;
	try {
		const byShopDomain = await supabaseSelectFirst(
			`widget_keys?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=public_id,shop_domain,domain,is_active,created_at,updated_at&order=updated_at.desc&limit=1`,
		);
		if (byShopDomain) return byShopDomain;
		return await supabaseSelectFirst(
			`widget_keys?domain=eq.${encodeURIComponent(shopDomain)}&select=public_id,shop_domain,domain,is_active,created_at,updated_at&order=updated_at.desc&limit=1`,
		);
	} catch (_error) {
		return null;
	}
}

function generateWidgetPublicId(shopDomain = "") {
	return `wgt_pub_${createHash("sha256")
		.update(`${shopDomain}:${Date.now()}:${randomUUID()}`)
		.digest("hex")
		.slice(0, 24)}`;
}

function generateWidgetSecretKey(shopDomain = "") {
	return `wgt_${createHash("sha256")
		.update(`secret:${shopDomain}:${Date.now()}:${randomUUID()}`)
		.digest("hex")
		.slice(0, 16)}`;
}

async function ensureWidgetKeyDomainAlias(widgetKey, shopKey) {
	if (!shouldBackfillWidgetKeyDomainAlias(widgetKey, shopKey)) return;
	try {
		await supabaseRequest(
			`widget_keys?public_id=eq.${encodeURIComponent(String(widgetKey.public_id))}`,
			{
				method: "PATCH",
				headers: { Prefer: "return=minimal" },
				body: JSON.stringify({
					domain: shopKey,
					updated_at: new Date().toISOString(),
				}),
			},
		);
	} catch (_error) {
		// best-effort alias backfill
	}
}

async function createWidgetKeyFallback(shopDomain, aliasDomain = "") {
	if (!shopDomain) return null;
	const publicId = generateWidgetPublicId(shopDomain);
	const timestamp = new Date().toISOString();
	const resolvedAlias = String(aliasDomain || shopDomain).trim();
	const payloadVariants = [
		{
			public_id: publicId,
			shop_domain: shopDomain,
			domain: resolvedAlias,
			status: "active",
			is_active: true,
			name: "Default Widget Key",
			key: generateWidgetSecretKey(shopDomain),
			created_at: timestamp,
			updated_at: timestamp,
		},
		{
			public_id: publicId,
			shop_domain: shopDomain,
			status: "active",
			name: "Default Widget Key",
			key: generateWidgetSecretKey(shopDomain),
			created_at: timestamp,
			updated_at: timestamp,
		},
		{
			public_id: publicId,
			shop_domain: shopDomain,
			is_active: true,
			created_at: timestamp,
			updated_at: timestamp,
		},
	];

	for (const payload of payloadVariants) {
		try {
			const response = await supabaseRequest("widget_keys?on_conflict=shop_domain&select=public_id,shop_domain", {
				method: "POST",
				headers: {
					Prefer: "resolution=merge-duplicates,return=representation",
				},
				body: JSON.stringify([payload]),
			});
			if (!response.ok) continue;
			const rows = await response.json().catch(() => []);
			const row = Array.isArray(rows) ? rows[0] : null;
			if (row?.public_id) return row;
		} catch (_error) {
			// try next payload shape
		}
	}

	return null;
}

async function resolveWidgetPublicId(storeId, storeUrl = "") {
	const normalizedDomain = normalizeStoreUrl(storeUrl);
	const shopKey = getCanonicalShopKey(storeId);
	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl);
	if (normalizedDomain) {
		await ensureShopifyCompatShop(storeId, normalizedDomain, shopRecord);
	}

	const directCandidates = [normalizedDomain, shopKey].filter(Boolean);
	for (const candidate of directCandidates) {
		const widgetKey = await findWidgetKeyByShopDomain(candidate);
		if (widgetKey?.public_id && widgetKey?.is_active !== false) {
			if (shopKey) {
				await ensureWidgetKeyDomainAlias(widgetKey, shopKey);
			}
			return String(widgetKey.public_id);
		}
	}

	const recordCandidates = [
		shopRecord?.public_id,
		shopRecord?.shop_domain,
		shopRecord?.store_url,
		shopRecord?.platform_store_url,
	]
		.map((value) => String(value || "").trim())
		.filter(Boolean);

	for (const candidate of recordCandidates) {
		if (candidate.startsWith("wgt_pub_")) {
			return candidate;
		}
		const widgetKey = await findWidgetKeyByShopDomain(normalizeStoreUrl(candidate) || candidate);
		if (widgetKey?.public_id) {
			return String(widgetKey.public_id);
		}
	}

	const creationCandidates = [normalizedDomain, shopKey].filter(Boolean);
	for (const candidate of creationCandidates) {
		try {
			const created = await supabaseRpc("create_widget_key_for_shop", {
				shop_domain_param: candidate,
			});
			if (created?.public_id) {
				if (shopKey) {
					await ensureWidgetKeyDomainAlias(
						{ public_id: created.public_id, shop_domain: candidate, domain: null },
						shopKey,
					);
				}
				return String(created.public_id);
			}
		} catch (_error) {
			// try next candidate
		}
	}

	for (const candidate of creationCandidates) {
		const created = await createWidgetKeyFallback(candidate, shopKey || candidate);
		if (created?.public_id) {
			return String(created.public_id);
		}
	}

	return "";
}

async function reactivateWidgetKeysForStore(storeId, storeUrl = "") {
	const shopKey = getCanonicalShopKey(storeId);
	const normalizedDomain = normalizeStoreUrl(storeUrl);
	const candidates = Array.from(new Set([normalizedDomain, shopKey].filter(Boolean)));
	const results = [];
	for (const candidate of candidates) {
		const result = await reactivateWidgetKeyForShop({
			shopDomain: candidate,
			supabaseSelectFirst,
			supabaseRequest,
			generateWidgetPublicId,
		});
		results.push({ shopDomain: candidate, ...result });
	}
	return results;
}

async function ensureAdminBillingActive(storeId, storeUrl, res) {
	if (!storeId) return true;
	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl).catch(() => null);
	if (!shopRecord) return true;
	if (isBillingActive(shopRecord)) return true;
	sendJson(res, 402, { error: "billing_inactive" });
	return false;
}

async function enrichTryonRequestBody(rawBody, contentType) {
	if (!rawBody?.length) {
		return { body: rawBody, contentType };
	}

	if (String(contentType).includes("multipart/form-data")) {
		try {
			const request = new Request("http://localhost/api/widget/tryon", {
				method: "POST",
				headers: { "Content-Type": contentType },
				body: rawBody,
			});
			const formData = await request.formData();
			const incomingPublicId = String(formData.get("public_id") || "").trim();
			if (isUsableWidgetPublicId(incomingPublicId)) {
				return { body: rawBody, contentType };
			}
			const rawShopDomain = String(formData.get("shop_domain") || "").trim();
			const storeId = extractNuvemshopStoreId(formData.get("store_id"), rawShopDomain);
			const shopDomain = normalizeStoreUrl(rawShopDomain);
			const resolvedPublicId = await resolveWidgetPublicId(storeId, shopDomain);
			if (!resolvedPublicId) {
				return { body: rawBody, contentType };
			}
			formData.set("public_id", resolvedPublicId);
			const response = new Response(formData);
			return {
				body: Buffer.from(await response.arrayBuffer()),
				contentType: response.headers.get("content-type") || contentType,
			};
		} catch (_error) {
			return { body: rawBody, contentType };
		}
	}

	if (String(contentType).includes("application/json")) {
		const enriched = await enrichJsonWidgetPublicId(rawBody, (storeId, rawDomain) =>
			resolveWidgetPublicId(storeId, normalizeStoreUrl(rawDomain)),
		);
		return {
			body: enriched.body,
			contentType: enriched.changed ? "application/json" : contentType,
		};
	}

	return { body: rawBody, contentType };
}

async function parseTryonDebugInput(rawBody, contentType) {
	const input = {
		contentType: String(contentType || ""),
		storeId: "",
		shopDomain: "",
		publicId: "",
		parseError: "",
	};
	if (!rawBody?.length) return input;
	try {
		if (String(contentType).includes("multipart/form-data")) {
			const request = new Request("http://localhost/api/widget/tryon", {
				method: "POST",
				headers: { "Content-Type": contentType },
				body: rawBody,
			});
			const formData = await request.formData();
			const resolved = resolveTryonStoreContext({
				storeId: String(formData.get("store_id") || "").trim(),
				shopDomain: String(formData.get("shop_domain") || formData.get("shopDomain") || "").trim(),
			});
			return {
				...input,
				storeId: resolved.storeId,
				shopDomain: resolved.shopDomain,
				publicId: String(formData.get("public_id") || "").trim(),
			};
		}
		if (String(contentType).includes("application/json")) {
			const payload = JSON.parse(rawBody.toString("utf8") || "{}");
			const resolved = resolveTryonStoreContext({
				storeId: String(payload.store_id || "").trim(),
				shopDomain: String(payload.shop_domain || payload.shopDomain || payload.store_domain || "").trim(),
			});
			return {
				...input,
				storeId: resolved.storeId,
				shopDomain: resolved.shopDomain,
				publicId: String(payload.public_id || "").trim(),
			};
		}
		return input;
	} catch (error) {
		return {
			...input,
			parseError: error?.message || "unknown",
		};
	}
}

async function getWidgetKeyByPublicId(publicId) {
	if (!publicId) return null;
	try {
		return await supabaseSelectFirst(
			`widget_keys?public_id=eq.${encodeURIComponent(publicId)}&select=public_id,shop_domain,domain,user_id,status,is_active&limit=1`,
		);
	} catch (_error) {
		return null;
	}
}

async function getShopifyCompatByDomain(shopDomain) {
	if (!shopDomain) return null;
	try {
		return await supabaseSelectFirst(
			`shopify_shops?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=shop_domain,billing_status,plan,billing_cycle_end&limit=1`,
		);
	} catch (_error) {
		return null;
	}
}

async function inspectWidgetPublicIdResolution(storeId, storeUrl = "") {
	const normalizedDomain = normalizeStoreUrl(storeUrl);
	const shopKey = getCanonicalShopKey(storeId);
	const directCandidates = [normalizedDomain, shopKey].filter(Boolean);
	for (const candidate of directCandidates) {
		const widgetKey = await findWidgetKeyByShopDomain(candidate);
		if (widgetKey?.public_id) {
			return {
				path: "direct",
				candidate,
				publicId: String(widgetKey.public_id),
				wouldSkipCompatSync: true,
			};
		}
	}

	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl);
	const recordCandidates = [
		shopRecord?.public_id,
		shopRecord?.shop_domain,
		shopRecord?.store_url,
		shopRecord?.platform_store_url,
	]
		.map((value) => String(value || "").trim())
		.filter(Boolean);
	for (const candidate of recordCandidates) {
		if (candidate.startsWith("wgt_pub_")) {
			return {
				path: "record-public-id",
				candidate,
				publicId: candidate,
				wouldSkipCompatSync: false,
			};
		}
		const widgetKey = await findWidgetKeyByShopDomain(normalizeStoreUrl(candidate) || candidate);
		if (widgetKey?.public_id) {
			return {
				path: "record-domain",
				candidate,
				publicId: String(widgetKey.public_id),
				wouldSkipCompatSync: false,
			};
		}
	}

	return {
		path: "creation-needed",
		candidate: normalizedDomain || shopKey || "",
		publicId: "",
		wouldSkipCompatSync: false,
	};
}

async function buildTryonDebugSnapshot(rawBody, contentType) {
	const incoming = await parseTryonDebugInput(rawBody, contentType);
	const resolution = await inspectWidgetPublicIdResolution(incoming.storeId, incoming.shopDomain);
	const resolvedPublicId =
		incoming.publicId ||
		(await resolveWidgetPublicId(incoming.storeId, incoming.shopDomain));
	const widgetKey = await getWidgetKeyByPublicId(resolvedPublicId);
	const widgetShopDomain =
		normalizeStoreUrl(widgetKey?.shop_domain) || normalizeStoreUrl(widgetKey?.domain);
	const requestShop = await getShopifyCompatByDomain(incoming.shopDomain);
	const widgetShop = await getShopifyCompatByDomain(widgetShopDomain);
	return {
		incoming,
		resolution,
		resolvedPublicId: resolvedPublicId || "",
		widgetKey: widgetKey
			? {
					publicId: widgetKey.public_id || "",
					shopDomain: widgetKey.shop_domain || "",
					domain: widgetKey.domain || "",
					hasUserId: Boolean(widgetKey.user_id),
					status: widgetKey.status || "",
					isActive: widgetKey.is_active ?? null,
			  }
			: null,
		requestShop: requestShop
			? {
					shopDomain: requestShop.shop_domain || "",
					billingStatus: requestShop.billing_status || "",
					plan: requestShop.plan || "",
			  }
			: null,
		widgetShop: widgetShop
			? {
					shopDomain: widgetShop.shop_domain || "",
					billingStatus: widgetShop.billing_status || "",
					plan: widgetShop.plan || "",
			  }
			: null,
	};
}

function normalizeWidgetFontMode(value) {
	return String(value || "").trim().toLowerCase() === "omafit" ? "omafit" : "store";
}

async function saveWidgetConfig(storeId, payload, storeUrl = "") {
	storefrontCache.invalidateStore(storeId);
	const shopKey = getCanonicalShopKey(storeId);
	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl).catch(() => null);
	const planId = normalizePlanId(shopRecord?.plan || "ondemand");
	const heroAllowed = hasGrowthPlusPlan(planId);
	const radius = Number(payload?.cta_button_border_radius);
	const bg = String(payload?.tryon_layout_background_image || "").trim();
	const record = {
		shop_domain: shopKey,
		link_text: String(payload.link_text || "Ver meu tamanho ideal"),
		store_logo: payload.store_logo ? String(payload.store_logo) : null,
		primary_color: String(payload.primary_color || "#810707"),
		widget_enabled: payload.widget_enabled !== false,
		excluded_collections: Array.isArray(payload.excluded_collections)
			? payload.excluded_collections.map((value) => String(value))
			: [],
		admin_locale: String(payload.admin_locale || "pt-BR"),
		embed_position:
			payload.embed_position === "above_buy_buttons" ? "above_buy_buttons" : "below_buy_buttons",
		cta_type: payload.cta_type === "button" ? "button" : "link",
		cta_button_border_radius: Number.isFinite(radius)
			? Math.max(0, Math.min(40, Math.round(radius)))
			: 40,
		tryon_layout: normalizeWidgetLayout(payload.tryon_layout, heroAllowed),
		tryon_layout_background_image: bg || null,
		tryon_enabled: payload.tryon_enabled !== false,
		font_mode: normalizeWidgetFontMode(payload.font_mode),
		updated_at: new Date().toISOString(),
	};
	let rows;
	try {
		rows = await supabaseUpsert("widget_configurations", [record], {
			onConflict: "shop_domain",
		});
	} catch (err) {
		if (String(err?.message || "").includes("font_mode")) {
			const { font_mode: _ignored, ...fallbackRecord } = record;
			rows = await supabaseUpsert("widget_configurations", [fallbackRecord], {
				onConflict: "shop_domain",
			});
		} else {
			throw err;
		}
	}
	const saved = Array.isArray(rows) ? rows[0] || record : record;
	return normalizeWidgetConfigForClient(saved, planId);
}

async function getSizeCharts(storeId) {
	if (!storeId) return [];
	const shopKey = getCanonicalShopKey(storeId);
	try {
		return await supabaseSelectAll(
			`size_charts?shop_domain=eq.${encodeURIComponent(shopKey)}&select=*&order=updated_at.desc&limit=1000`,
		);
	} catch (_error) {
		return [];
	}
}

/** Alinhado ao `normalizeChartHandle` do widget (match com slug da URL / handle no admin). */
function normalizeCollectionHandleForMatch(value) {
	return String(value || "")
		.trim()
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "");
}

/**
 * Alinhar com `isFootwearSizeChart` em `src/shared/sizeChartFootwear.ts`.
 * Cobre tipo `footwear` e legado (só medida `tamanho_pe` sem tipo explícito).
 */
function isFootwearSizeChartRow(chart) {
	if (!chart || typeof chart !== "object") return false;
	const t = String(chart.collection_type || "")
		.toLowerCase()
		.trim();
	if (t === "footwear") return true;
	const refs = Array.isArray(chart.measurement_refs)
		? chart.measurement_refs.map((r) => String(r || "").trim())
		: [];
	if (refs.length === 1 && refs[0] === "tamanho_pe") return true;
	return false;
}

function countFootwearSizeChartRows(charts) {
	if (!Array.isArray(charts)) return 0;
	return charts.reduce((n, c) => n + (isFootwearSizeChartRow(c) ? 1 : 0), 0);
}

function listFootwearCollectionHandles(charts) {
	if (!Array.isArray(charts)) return [];
	const set = new Set();
	for (const chart of charts) {
		if (!isFootwearSizeChartRow(chart)) continue;
		const normalized = normalizeCollectionHandleForMatch(chart.collection_handle);
		if (normalized) set.add(normalized);
	}
	return Array.from(set);
}

function sizeChartRowKey(row) {
	return `${String(row?.collection_handle ?? "")}|${String(row?.product_handle ?? "")}|${String(row?.gender ?? "")}`;
}

async function saveSizeCharts(storeId, charts) {
	storefrontCache.invalidateStore(storeId);
	const shopKey = getCanonicalShopKey(storeId);
	const payload = (Array.isArray(charts) ? charts : [])
		.map((chart) => ({
			shop_domain: shopKey,
			collection_handle: String(chart?.collection_handle || ""),
			product_handle: String(chart?.product_handle || ""),
			gender: String(chart?.gender || ""),
			gender_scope: chart?.gender_scope || "both",
			collection_type: chart?.collection_type ?? "upper",
			collection_elasticity: chart?.collection_elasticity ?? "structured",
			measurement_refs: Array.isArray(chart?.measurement_refs)
				? chart.measurement_refs
				: ["peito", "cintura", "quadril"],
			sizes: Array.isArray(chart?.sizes) ? chart.sizes : [],
		}))
		.filter((row) => row.gender && row.sizes.length > 0);

	if (payload.length > 0) {
		await supabaseUpsert("size_charts", payload, {
			onConflict: "shop_domain,collection_handle,product_handle,gender",
		});
	}

	const keepKeys = new Set(payload.map(sizeChartRowKey));
	const existing = await getSizeCharts(storeId);
	const orphanIds = existing
		.filter((row) => !keepKeys.has(sizeChartRowKey(row)))
		.map((row) => row.id)
		.filter(Boolean);
	for (let i = 0; i < orphanIds.length; i += 50) {
		const batch = orphanIds.slice(i, i + 50).map((id) => encodeURIComponent(String(id))).join(",");
		await supabaseDelete(`size_charts?id=in.(${batch})`);
	}

	return getSizeCharts(storeId);
}

function toUsageSummary(shopRecord) {
	const planId = normalizePlanId(shopRecord?.plan || "ondemand");
	const planDef = getPlanDefinition(planId);
	const isEnterprise = planId === "enterprise";
	const isOnDemand = ["ondemand", "basic", "starter", "free"].includes(planId);
	const imagesIncluded =
		Number(shopRecord?.images_included ?? planDef.imagesIncluded) || planDef.imagesIncluded;
	const freeImagesUsed = Math.min(50, Number(shopRecord?.free_images_used || 0) || 0);
	const imagesUsedMonth = Number(shopRecord?.images_used_month || 0) || 0;
	const imagesUsed = isOnDemand ? freeImagesUsed + imagesUsedMonth : imagesUsedMonth;
	const remaining = isEnterprise
		? null
		: isOnDemand
			? Math.max(0, 50 - Math.min(50, imagesUsed))
			: Math.max(0, imagesIncluded - imagesUsedMonth);
	const extraImages = isEnterprise ? 0 : Math.max(0, imagesUsed - imagesIncluded);
	const pricePerExtraImage =
		Number(shopRecord?.price_per_extra_image ?? planDef.pricePerExtraImage) ||
		planDef.pricePerExtraImage;
	const pendingOverageAmount = Number(shopRecord?.pending_overage_amount || 0) || 0;
	const pendingOverageUnits = Number(shopRecord?.pending_overage_units || 0) || 0;
	const extraCost = Number((extraImages * pricePerExtraImage).toFixed(2));
	return {
		plan: planId,
		imagesIncluded,
		imagesUsed,
		remaining,
		extraImages,
		pricePerExtraImage,
		currency: shopRecord?.currency || planDef.currency,
		...(() => {
			if (isEnterprise) return { percentage: 0, percentageLabel: "0%" };
			const calc = calculateUsagePercentage(imagesUsed, imagesIncluded, isOnDemand);
			return { percentage: calc.percentage, percentageLabel: calc.percentageLabel };
		})(),
		unlimited: isEnterprise,
		pendingOverageAmount,
		pendingOverageUnits,
		extraCost,
		billingMode: String(shopRecord?.billing_mode || getBillingMode()),
	};
}

function normalizeWidgetLayout(value, heroAllowed) {
	const raw = String(value || "").trim().toLowerCase();
	if (raw === "hero" && heroAllowed) return "hero";
	if (raw === "sidebar") return "sidebar";
	return "default";
}

async function expandExcludedCategoryTokens(session, excludedCollections = []) {
	const fallback = Array.isArray(excludedCollections)
		? excludedCollections.map((value) => String(value ?? "").trim()).filter(Boolean)
		: [];
	if (!session || fallback.length === 0) return fallback;
	const categories = await listCategories(session).catch(() => []);
	return expandExcludedCategorySet(fallback, categories);
}

function normalizeWidgetConfigForClient(config, planId = "ondemand") {
	const heroAllowed = hasGrowthPlusPlan(planId);
	const radius = Number(config?.cta_button_border_radius);
	return {
		link_text: String(config?.link_text || "Ver meu tamanho ideal"),
		store_logo: config?.store_logo ? String(config.store_logo) : "",
		primary_color: String(config?.primary_color || "#810707"),
		widget_enabled: config?.widget_enabled !== false,
		excluded_collections: Array.isArray(config?.excluded_collections)
			? config.excluded_collections.map((value) => String(value))
			: [],
		admin_locale: String(config?.admin_locale || "pt-BR"),
		embed_position:
			config?.embed_position === "above_buy_buttons" ? "above_buy_buttons" : "below_buy_buttons",
		cta_type: config?.cta_type === "button" ? "button" : "link",
		cta_button_border_radius: Number.isFinite(radius)
			? Math.max(0, Math.min(40, Math.round(radius)))
			: 40,
		tryon_layout: normalizeWidgetLayout(config?.tryon_layout, heroAllowed),
		tryon_layout_background_image: config?.tryon_layout_background_image
			? String(config.tryon_layout_background_image)
			: "",
		tryon_enabled: config?.tryon_enabled !== false,
		font_mode: normalizeWidgetFontMode(config?.font_mode),
	};
}

async function getBillingSummary(storeId, storeUrl = "") {
	const shopRecord = await loadLegacyShopRecord(storeId, storeUrl);
	if (!shopRecord) {
		const planDef = getPlanDefinition("ondemand");
		return {
			plan: "ondemand",
			billingStatus: "inactive",
			usage: toUsageSummary({
				plan: "ondemand",
				images_included: planDef.imagesIncluded,
				images_used_month: 0,
				price_per_extra_image: planDef.pricePerExtraImage,
				currency: planDef.currency,
			}),
			plans: getPlanCatalog("ondemand"),
			stripe: buildStripeBillingSummary(null),
		};
	}
	return {
		plan: normalizePlanId(shopRecord.plan || "ondemand"),
		billingStatus: String(shopRecord.billing_status || "active").toLowerCase(),
		usage: toUsageSummary(shopRecord),
		plans: getPlanCatalog(shopRecord.plan || "ondemand"),
		stripe: buildStripeBillingSummary(shopRecord),
	};
}

function buildBillingDebugChecks(snapshot) {
	const issues = [];
	const recommendations = [];
	const billingMode = String(snapshot.billingMode || "self");
	const conceptCode = String(snapshot.effectiveConceptCode || "").trim();
	const serviceId = String(snapshot.effectiveServiceId || "").trim();
	const subscription = snapshot.subscription || null;
	const webhookState = snapshot.webhookState || {};
	const selfBillingActive = shouldUseSelfBilling(billingMode, conceptCode);

	if (!snapshot.hasConfiguredAppId) {
		issues.push("NUVEMSHOP_APP_ID nao configurado.");
		recommendations.push("Defina NUVEMSHOP_APP_ID no ambiente de producao.");
	}
	if (!snapshot.webhookBaseUrl) {
		issues.push("NUVEMSHOP_WEBHOOK_BASE_URL nao configurado ou sem HTTPS.");
		recommendations.push(
			"Configure NUVEMSHOP_WEBHOOK_BASE_URL com a URL publica HTTPS do app.",
		);
	}
	if (!selfBillingActive) {
		if (!snapshot.hasPartnerSecret) {
			issues.push("NUVEMSHOP_CLIENT_SECRET ausente — Billing API indisponivel.");
			recommendations.push("Defina NUVEMSHOP_CLIENT_SECRET no Railway.");
		}
		if (!conceptCode) {
			issues.push(
				"concept_code ausente — cobranca nativa da Nuvemshop nao pode ser vinculada.",
			);
			recommendations.push(
				"Aguarde o webhook subscription/updated apos a instalacao ou defina NUVEMSHOP_BILLING_CONCEPT_CODE.",
			);
		}
		if (snapshot.partnerApiProbe?.status === 401) {
			issues.push("Billing API retornou 401 — verifique NUVEMSHOP_CLIENT_SECRET e NUVEMSHOP_APP_ID.");
		}
		if (snapshot.partnerApiProbe?.status === 404 && conceptCode) {
			issues.push("Assinatura nao encontrada na Billing API para o concept_code atual.");
			recommendations.push(
				"Confirme no Partner Portal que billing esta habilitado e que a loja aceitou o plano na instalacao.",
			);
		}
	} else {
		recommendations.push(
			"Billing proprio ativo — excedentes de try-on sao acumulados em pending_overage_amount no Supabase.",
		);
		if (Number(snapshot.recordPendingOverageAmount || 0) > 0) {
			recommendations.push(
				`Saldo pendente de excedente: ${Number(snapshot.recordPendingOverageAmount).toFixed(2)} ${snapshot.recordCurrency || "BRL"}.`,
			);
		}
		if (!snapshot.selfBillingSchemaReady) {
			issues.push(
				"Colunas de billing proprio ausentes no Supabase — execute docs/supabase_self_billing.sql.",
			);
		}
	}
	if (!webhookState.subscriptionUpdatedWebhook) {
		issues.push("Webhook subscription/updated nao registrado para esta loja.");
		recommendations.push(
			"Reinstale o app ou chame POST /api/admin/sync para registrar webhooks.",
		);
	}
	const orderPaidRegistered = Boolean(
		webhookState.events?.some((item) => item?.event === "order/paid"),
	);
	if (!orderPaidRegistered) {
		issues.push("Webhook order/paid nao registrado para esta loja.");
		if (snapshot.hasOrdersScope === false) {
			recommendations.push(
				"Ative o escopo read_orders no Partner Portal, salve o app, desinstale e reinstale na loja.",
			);
		} else {
			recommendations.push(
				"Use Sincronizar loja no admin. Se continuar falhando, reinstale o app para renovar permissoes.",
			);
		}
	}
	if (billingMode === "auto" && !conceptCode && !selfBillingActive) {
		recommendations.push(
			"Enquanto concept_code estiver ausente, trocas de plano usam self-billing (apenas Supabase).",
		);
	}

	const nativeBillingReady =
		!selfBillingActive &&
		Boolean(conceptCode) &&
		Boolean(serviceId) &&
		Boolean(snapshot.hasPartnerSecret) &&
		Boolean(snapshot.hasConfiguredAppId) &&
		Boolean(subscription?.concept_code || subscription?.store_id) &&
		snapshot.partnerApiProbe?.ok === true;

	const selfBillingReady =
		selfBillingActive &&
		Boolean(webhookState.registered) &&
		orderPaidRegistered &&
		snapshot.selfBillingSchemaReady !== false;

	const chargesReady = selfBillingActive
		? selfBillingReady
		: nativeBillingReady && Boolean(webhookState.subscriptionUpdatedWebhook);

	return {
		nativeBillingReady,
		selfBillingReady,
		chargesReady,
		selfBillingActive,
		webhooksReady: Boolean(webhookState.subscriptionUpdatedWebhook),
		partnerApiReachable: snapshot.partnerApiProbe?.ok === true,
		likelySelfBilling: selfBillingActive,
		issues,
		recommendations,
	};
}

async function buildBillingDebugSnapshot(storeId, storeUrl = "") {
	const storeRecord = await loadLegacyShopRecord(storeId, storeUrl).catch(() => null);
	const credentialRecord = await loadNuvemshopCredential(storeId).catch(() => null);
	const session = await resolveSession(storeId, storeUrl).catch(() => null);
	const webhookBaseUrl = getWebhookPublicBaseUrl({ headers: {} }) || "";
	const expectedWebhookUrl = webhookBaseUrl
		? `${webhookBaseUrl}/api/webhooks/nuvemshop`
		: "";
	let webhookState = {
		registered: false,
		subscriptionUpdatedWebhook: false,
		webhookCount: 0,
		events: [],
		expectedUrl: expectedWebhookUrl,
	};
	if (session?.accessToken && session?.storeId) {
		try {
			const response = await nuvemshopApi(session, "/webhooks?per_page=200&page=1", {
				method: "GET",
			});
			const hooks = response.ok ? await response.json().catch(() => []) : [];
			const subscriptionWebhook = Array.isArray(hooks)
				? hooks.find(
						(item) =>
							item?.event === "subscription/updated" &&
							(!expectedWebhookUrl || item?.url === expectedWebhookUrl),
				  )
				: null;
			webhookState = {
				registered: Array.isArray(hooks) && hooks.length > 0,
				subscriptionUpdatedWebhook: Boolean(subscriptionWebhook),
				webhookCount: Array.isArray(hooks) ? hooks.length : 0,
				events: Array.isArray(hooks)
					? hooks.map((item) => ({
							event: String(item?.event || ""),
							url: String(item?.url || ""),
					  }))
					: [],
				expectedUrl: expectedWebhookUrl,
				listStatus: response.status,
			};
		} catch (error) {
			webhookState = {
				...webhookState,
				error: String(error?.message || "unknown"),
			};
		}
	}

	const sessionConceptCode = String(session?.billingConceptCode || "").trim();
	const credentialConceptCode = String(credentialRecord?.billing_concept_code || "").trim();
	const fallbackConceptCode = String(getBillingConceptCodeFallback() || "").trim();
	const effectiveConceptCode =
		sessionConceptCode || credentialConceptCode || fallbackConceptCode;
	const effectiveServiceId = String(
		session?.billingServiceId ||
			credentialRecord?.billing_service_id ||
			getNuvemshopAppId() ||
			"",
	).trim();

	let discovery = null;
	if (!sessionConceptCode && !credentialConceptCode) {
		discovery = await discoverBillingIdentifiers(storeId, storeUrl, storeRecord).catch(
			() => null,
		);
	}

	const resolvedConceptCode =
		effectiveConceptCode || String(discovery?.conceptCode || "").trim();
	const resolvedServiceId = effectiveServiceId || String(discovery?.serviceId || "").trim();

	let subscription = null;
	let partnerApiProbe = { ok: false, reason: "not_attempted" };
	if (resolvedConceptCode && resolvedServiceId) {
		try {
			const response = await nuvemshopPartnerActionRequest(
				`/concepts/${encodeURIComponent(resolvedConceptCode)}/services/${encodeURIComponent(resolvedServiceId)}/subscriptions`,
				{ method: "GET" },
			);
			const text = await response.text().catch(() => "");
			partnerApiProbe = {
				ok: response.ok,
				status: response.status,
				reason: response.ok ? "subscription_found" : parseSupabaseError(text)?.message || text,
			};
			if (response.ok && text) {
				subscription = JSON.parse(text);
			}
		} catch (error) {
			partnerApiProbe = {
				ok: false,
				reason: String(error?.message || "partner_api_failed"),
			};
		}
	} else {
		partnerApiProbe = {
			ok: false,
			reason: "missing_identifiers",
			skipped: true,
		};
	}

	const snapshot = {
		storeId,
		storeUrl,
		billingMode: getBillingMode(),
		configuredAppId: String(getNuvemshopAppId() || ""),
		hasConfiguredAppId: Boolean(getNuvemshopAppId()),
		hasPartnerSecret: Boolean(getPartnerActionToken()),
		webhookBaseUrl,
		hasSession: Boolean(session),
		hasStoreRecord: Boolean(storeRecord),
		hasCredentialRecord: Boolean(credentialRecord),
		hasAccessToken: Boolean(session?.accessToken),
		sessionStoreId: String(session?.storeId || ""),
		sessionStoreUrl: String(session?.store?.url || ""),
		sessionBillingConceptCode: sessionConceptCode,
		sessionBillingServiceId: String(session?.billingServiceId || ""),
		oauthScope: String(session?.scope || ""),
		hasOrdersScope: hasOrdersScope(session?.scope || ""),
		credentialBillingConceptCode: credentialConceptCode,
		credentialBillingServiceId: String(credentialRecord?.billing_service_id || ""),
		credentialBillingNextExecution: credentialRecord?.billing_next_execution || null,
		effectiveConceptCode: resolvedConceptCode,
		effectiveServiceId: resolvedServiceId,
		sessionWebhooksSyncedAt: session?.webhooksSyncedAt || null,
		fallbackConceptCode,
		recordPlan: String(storeRecord?.plan || ""),
		recordBillingStatus: String(storeRecord?.billing_status || ""),
		recordStoreUrl: String(storeRecord?.store_url || storeRecord?.platform_store_url || ""),
		recordBillingCycleEnd: storeRecord?.billing_cycle_end || null,
		recordSubscriptionAmount: storeRecord?.subscription_amount_value ?? null,
		recordPendingOverageAmount: Number(storeRecord?.pending_overage_amount || 0) || 0,
		recordPendingOverageUnits: Number(storeRecord?.pending_overage_units || 0) || 0,
		recordCurrency: String(storeRecord?.currency || "BRL"),
		recordBillingMode: String(storeRecord?.billing_mode || getBillingMode()),
		selfBillingSchemaReady:
			!storeRecord ||
			Object.prototype.hasOwnProperty.call(storeRecord, "pending_overage_amount"),
		credentialUpdatedAt: credentialRecord?.updated_at || null,
		discovery,
		subscription,
		partnerApiProbe,
		webhookState,
		webhookAudit: readWebhookAudit()
			.filter((item) => String(item?.storeId || "") === String(storeId || ""))
			.slice(0, 5),
	};
	snapshot.checks = buildBillingDebugChecks(snapshot);
	return snapshot;
}

async function saveBillingPlan(storeId, planId, storeUrl = "", billingInterval = "monthly") {
	storefrontCache.invalidateStore(storeId);
	const normalizedPlanId = normalizePlanId(planId || "ondemand");
	const planDef = getPlanDefinition(normalizedPlanId);
	const requestedStoreUrl = normalizeStoreUrl(storeUrl);
	const storeRecord = await loadLegacyShopRecord(storeId, requestedStoreUrl);
	const session = await resolveSession(
		storeId,
		requestedStoreUrl || storeRecord?.store_url || storeRecord?.platform_store_url || "",
	);
	const storeInfo = session?.store || storeRecord || { id: storeId };
	let billingIdentifiers = resolveBillingIdentifiers(storeId);

	if (!billingIdentifiers.conceptCode || !billingIdentifiers.serviceId) {
		const discovered = await discoverBillingIdentifiers(
			storeId,
			requestedStoreUrl || String(storeInfo?.url || ""),
			storeRecord,
		);
		if (discovered.conceptCode && discovered.serviceId) {
			billingIdentifiers = {
				conceptCode: discovered.conceptCode,
				serviceId: discovered.serviceId,
			};
		}
		const discoveryAttempts = discovered?.attempts || [];
		if (!billingIdentifiers.conceptCode || !billingIdentifiers.serviceId) {
		const billingMode = getBillingMode();
		if (shouldUseSelfBilling(billingMode, billingIdentifiers.conceptCode)) {
			const rate = await resolveUsdToBrlRate();
			usdBrlRateCache = {
				value: rate,
				expiresAt: Date.now() + 1000 * 60 * 60 * 12,
			};

			if (
				isStripeConfigured() &&
				planRequiresStripeCheckout(normalizedPlanId)
			) {
				if (storeRecord?.stripe_subscription_id) {
					const updated = await updateStripeSubscriptionPlan({
						storeId,
						planId: normalizedPlanId,
						billingInterval,
						subscriptionId: storeRecord.stripe_subscription_id,
						supabaseRequest,
						upsertStoreRecord,
						session,
						storeInfo,
						getPlanDefinition,
						convertUsdToBrl,
						usdRate: rate,
					});
					if (updated.updated) {
						return updated.record;
					}
				}
				const baseUrl = getPublicBaseUrl({ headers: {} }).replace(/\/+$/, "");
				const query = new URLSearchParams({
					section: "billing",
					store_id: String(storeId),
				});
				if (requestedStoreUrl) query.set("store_url", requestedStoreUrl);
				const { session: checkoutSession } = await createStripeCheckoutSession({
					storeId,
					planId: normalizedPlanId,
					billingInterval,
					storeUrl: requestedStoreUrl,
					shopRecord: storeRecord,
					email: String(storeInfo?.email || storeRecord?.email || ""),
					storeName: String(storeInfo?.name || storeRecord?.name || ""),
					successUrl: `${baseUrl}/app.html?${query.toString()}&billing=success`,
					cancelUrl: `${baseUrl}/app.html?${query.toString()}&billing=cancel`,
					supabaseRequest,
					allowTrial: !storeRecord?.stripe_subscription_id,
				});
				return {
					checkoutRequired: true,
					checkoutUrl: checkoutSession.url,
					sessionId: checkoutSession.id,
					plan: normalizedPlanId,
					billingInterval: normalizeBillingInterval(billingInterval) || "monthly",
				};
			}

			return applySelfBillingPlan({
				storeId,
				planId: normalizedPlanId,
				planDef,
				storeUrl: requestedStoreUrl,
				storeInfo,
				storeRecord,
				session,
				supabaseRequest,
				upsertStoreRecord,
				normalizeStoreUrl,
				convertUsdToBrl,
				usdRate: rate,
				billingMode: "self",
			});
		}
		const error = new Error(
			"A assinatura da loja ainda nao informou o identificador de billing da Nuvemshop. Aguarde o webhook subscription/updated ou configure NUVEMSHOP_BILLING_CONCEPT_CODE.",
		);
		error.debug = await buildBillingDebugSnapshot(
			storeId,
			String(
				requestedStoreUrl ||
					session?.store?.url ||
					storeRecord?.store_url ||
					storeRecord?.platform_store_url ||
					"",
			),
		).catch(() => null);
		if (error.debug && typeof error.debug === "object") {
			error.debug.discoveryAttempts = discoveryAttempts;
		}
		throw error;
		}
	}

	await ensureNuvemshopBillingPlan(normalizedPlanId);
	const rate = await resolveUsdToBrlRate();
	usdBrlRateCache = {
		value: rate,
		expiresAt: Date.now() + 1000 * 60 * 60 * 12,
	};
	const monthlyPriceBrl = convertUsdToBrl(planDef.monthlyPriceUsd || 0, rate);
	const pricePerExtraImageBrl = convertUsdToBrl(planDef.usdPricePerExtraImage || 0, rate);
	const subscription = await patchNuvemshopSubscription({
		conceptCode: billingIdentifiers.conceptCode,
		serviceId: billingIdentifiers.serviceId,
		planId: normalizedPlanId,
		amountValue: monthlyPriceBrl,
		amountCurrency: "BRL",
	});

	persistSession({
		...(session || { storeId }),
		billingConceptCode: billingIdentifiers.conceptCode,
		billingServiceId: billingIdentifiers.serviceId,
		billingNextExecution: subscription?.next_execution || null,
	});

	return upsertStoreRecord(session || { storeId }, {
		...storeInfo,
		plan: planDef.id,
		billing_status: "active",
		images_included: planDef.imagesIncluded,
		price_per_extra_image: pricePerExtraImageBrl,
		currency: "BRL",
		billing_cycle_start: new Date().toISOString(),
		billing_cycle_end: subscription?.next_execution || null,
	});
}

async function resolveAnalyticsStoreContext(storeId, storeUrl = "") {
	const shopKey = getCanonicalShopKey(storeId);
	let normalizedInputUrl = normalizeStoreUrl(storeUrl);
	let session = null;
	let shopRecord = null;

	if (storeId) {
		try {
			session = await resolveSession(storeId, normalizedInputUrl);
		} catch (_error) {
			session = null;
		}
		if (!normalizedInputUrl) {
			normalizedInputUrl = normalizeStoreUrl(session?.store?.url || "");
		}
	}

	for (const candidateUrl of Array.from(new Set([normalizedInputUrl, ""]))) {
		if (!storeId) break;
		try {
			const row = await loadLegacyShopRecord(storeId, candidateUrl);
			if (row) {
				shopRecord = row;
				break;
			}
		} catch (_error) {
			// try next lookup
		}
	}

	if (!shopRecord && storeId) {
		try {
			const byShopKey = await supabaseSelectFirst(
				`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}&select=*`,
			);
			if (byShopKey) shopRecord = byShopKey;
		} catch (_error) {
			// non-blocking
		}
	}

	const resolvedStoreUrl = normalizeStoreUrl(
		normalizedInputUrl ||
			session?.store?.url ||
			shopRecord?.store_url ||
			shopRecord?.platform_store_url ||
			"",
	);
	if (!shopRecord && storeId && resolvedStoreUrl) {
		try {
			shopRecord = await loadLegacyShopRecord(storeId, resolvedStoreUrl);
		} catch (_error) {
			// keep previous shopRecord
		}
	}

	const widgetDomains = await loadWidgetKeyDomains(storeId, shopKey);
	const domainCandidates = expandAnalyticsDomainCandidates(
		buildAnalyticsDomainCandidates(
			shopKey,
			resolvedStoreUrl,
			shopRecord,
			session,
			widgetDomains,
		),
		shopKey,
	);

	return {
		shopKey,
		session,
		shopRecord,
		resolvedStoreUrl,
		domainCandidates,
	};
}

function filterAnalyticsRowsSince(rows, normalizedSince) {
	if (!normalizedSince || !Array.isArray(rows) || rows.length === 0) return rows;
	const sinceMs = new Date(normalizedSince).getTime();
	if (!Number.isFinite(sinceMs)) return rows;
	return rows.filter((row) => {
		const raw = row?.created_at || row?.session_start_time || row?.updated_at;
		const time = new Date(raw || "").getTime();
		return Number.isFinite(time) && time >= sinceMs;
	});
}

function buildAnalyticsDomainCandidates(
	shopKey,
	storeUrl = "",
	shopRecord = null,
	session = null,
	extraDomains = [],
) {
	const recordDomain = String(shopRecord?.shop_domain || "").trim();
	const values = [
		shopKey,
		storeUrl,
		session?.store?.url,
		shopRecord?.store_url,
		shopRecord?.platform_store_url,
		recordDomain,
		...extraDomains,
	];
	const set = new Set();
	for (const value of values) {
		const text = String(value || "").trim();
		if (!text) continue;
		set.add(text);
		const normalized = normalizeStoreUrl(text);
		if (normalized) set.add(normalized);
	}
	return Array.from(set);
}

async function loadWidgetKeyDomains(storeId, shopKey) {
	const domains = [];
	if (!storeId && !shopKey) return domains;
	const filters = [];
	if (shopKey) filters.push(`shop_domain.eq.${encodeURIComponent(shopKey)}`);
	if (storeId) filters.push(`user_id.eq.${encodeURIComponent(String(storeId))}`);
	if (filters.length === 0) return domains;
	try {
		const rows = await supabaseSelectAll(
			`widget_keys?select=shop_domain,domain&or=(${filters.join(",")})&limit=40`,
		);
		for (const row of rows) {
			for (const value of [row?.shop_domain, row?.domain]) {
				const text = String(value || "").trim();
				if (text) domains.push(text);
			}
		}
	} catch (_error) {
		// optional enrichment only
	}
	return domains;
}

function combineTryonSessionsWithMeasurements(sessionRows, measurements, normalizedSince, userId) {
	const normalize = (value) => String(value || "").trim().toLowerCase();
	const normalizedUserId = normalize(userId);
	const groupedMeasurements = new Map();
	for (const measurement of measurements) {
		const sid = normalize(measurement?.tryon_session_id || measurement?.tryonSessionId || "");
		if (!sid) continue;
		if (!groupedMeasurements.has(sid)) groupedMeasurements.set(sid, []);
		groupedMeasurements.get(sid).push(measurement);
	}

	const combined = [];
	for (const sessionRow of sessionRows) {
		if (normalizedSince) {
			const rowDate = sessionRow?.session_start_time || sessionRow?.created_at || "";
			if (rowDate && new Date(rowDate).getTime() < new Date(normalizedSince).getTime()) {
				continue;
			}
		}
		if (normalizedUserId) {
			const rowUserId = normalize(sessionRow?.user_id || "");
			if (rowUserId && rowUserId !== normalizedUserId) continue;
		}
		const sid = normalize(sessionRow?.id || "");
		if (!sid) continue;
		const measurementList = groupedMeasurements.get(sid) || [];
		if (measurementList.length === 0) continue;
		const latestMeasurement = measurementList[measurementList.length - 1];
		combined.push({
			...sessionRow,
			...latestMeasurement,
			created_at:
				sessionRow?.session_start_time ||
				sessionRow?.created_at ||
				latestMeasurement?.created_at ||
				latestMeasurement?.updated_at ||
				null,
			user_measurements: JSON.stringify(latestMeasurement),
			collection_handle:
				latestMeasurement?.collection_handle ||
				latestMeasurement?.collectionHandle ||
				"geral",
		});
	}
	return combined;
}

async function fetchUserMeasurementsSessionsByDomains(
	domainCandidates,
	normalizedSince,
	userId,
) {
	const normalize = (value) => String(value || "").trim().toLowerCase();
	let measurements = [];
	for (const candidate of domainCandidates) {
		try {
			const rows = await supabaseSelectAll(
				`user_measurements?shop_domain=eq.${encodeURIComponent(candidate)}&select=*&order=updated_at.desc&limit=500`,
			);
			if (Array.isArray(rows) && rows.length > 0) {
				measurements = rows;
				break;
			}
		} catch (_error) {
			// try next candidate
		}
	}
	if (measurements.length === 0) return [];

	const sessionIds = Array.from(
		new Set(
			measurements
				.map((item) => item?.tryon_session_id || item?.tryonSessionId)
				.filter(Boolean)
				.map((value) => String(value)),
		),
	);
	if (sessionIds.length === 0) return [];

	const sessionRows = [];
	for (let index = 0; index < sessionIds.length; index += 100) {
		const chunk = sessionIds.slice(index, index + 100).join(",");
		const rows = await supabaseSelectAll(
			`tryon_sessions?id=in.(${chunk})&select=id,user_id,session_start_time,session_end_time,created_at,updated_at,shop_name`,
		).catch(() => []);
		if (Array.isArray(rows) && rows.length > 0) sessionRows.push(...rows);
	}
	if (sessionRows.length === 0) return [];

	return combineTryonSessionsWithMeasurements(
		sessionRows,
		measurements,
		normalizedSince,
		userId,
	);
}

async function fetchSessionAnalyticsByDomains(domainCandidates, normalizedSince, userId) {
	const dateFilters = normalizedSince
		? [`created_at=gte.${encodeURIComponent(normalizedSince)}`]
		: [];
	const queryWithFilters = async (extraFilters, withDateFilters = true) => {
		const filters = [...extraFilters, ...(withDateFilters ? dateFilters : [])];
		const suffix = filters.length ? `&${filters.join("&")}` : "";
		for (const candidate of domainCandidates) {
			try {
				const rows = await supabaseSelectAll(
					`session_analytics?shop_domain=eq.${encodeURIComponent(candidate)}&select=*${suffix}&order=created_at.desc&limit=500`,
				);
				if (Array.isArray(rows) && rows.length > 0) return rows;
			} catch (_error) {
				// try next candidate
			}
		}
		return [];
	};
	if (userId) {
		const scoped = await queryWithFilters([`user_id=eq.${encodeURIComponent(userId)}`], true);
		if (scoped.length > 0) return scoped;
		const scopedUnfiltered = await queryWithFilters(
			[`user_id=eq.${encodeURIComponent(userId)}`],
			false,
		);
		const scopedFiltered = filterAnalyticsRowsSince(scopedUnfiltered, normalizedSince);
		if (scopedFiltered.length > 0) return scopedFiltered;
	}
	let rows = await queryWithFilters([], true);
	if (rows.length === 0 && normalizedSince) {
		const unfiltered = await queryWithFilters([], false);
		rows = filterAnalyticsRowsSince(unfiltered, normalizedSince);
	}
	return rows;
}

async function loadSessionAnalytics(
	shopKey,
	storeId,
	sinceIso,
	shopRecord = null,
	storeUrl = "",
	domainCandidatesInput = null,
) {
	const normalizedSince = String(sinceIso || "").trim();
	const userId = String(
		shopRecord?.user_id || shopRecord?.store_id || storeId || "",
	).trim();
	const isNuvemshopStore = String(shopKey || "").toLowerCase().startsWith("nuvemshop/");
	const analyticsUserId = isNuvemshopStore ? "" : userId;
	const normalize = (value) => String(value || "").trim().toLowerCase();
	const domainCandidates =
		Array.isArray(domainCandidatesInput) && domainCandidatesInput.length > 0
			? expandAnalyticsDomainCandidates(domainCandidatesInput, shopKey)
			: expandAnalyticsDomainCandidates(
					buildAnalyticsDomainCandidates(shopKey, storeUrl, shopRecord),
					shopKey,
				);
	const preferSessionAnalyticsFirst = String(shopKey || "").toLowerCase().startsWith("nuvemshop/");

	if (preferSessionAnalyticsFirst) {
		const fromAnalytics = await fetchSessionAnalyticsByDomains(
			domainCandidates,
			normalizedSince,
			analyticsUserId,
		);
		if (fromAnalytics.length > 0) return fromAnalytics;

		const fromMeasurements = await fetchUserMeasurementsSessionsByDomains(
			domainCandidates,
			normalizedSince,
			analyticsUserId,
		);
		if (fromMeasurements.length > 0) return fromMeasurements;
	}

	// 1) user_measurements scoped by shop_domain, joined with tryon_sessions.
	if (userId || domainCandidates.length > 0) {
		try {
			const fromMeasurements = await fetchUserMeasurementsSessionsByDomains(
				domainCandidates,
				normalizedSince,
				analyticsUserId,
			);
			if (fromMeasurements.length > 0) return fromMeasurements;
		} catch (_error) {
			// fallback chain below
		}
	}

	// 2) tryon_sessions scoped by user_id + user_measurements join.
	if (userId) {
		try {
			const baseFilter = normalizedSince
				? `&session_start_time=gte.${encodeURIComponent(normalizedSince)}`
				: "";
			let sessions = await supabaseSelectAll(
				`tryon_sessions?user_id=eq.${encodeURIComponent(userId)}&select=*&order=session_start_time.desc&limit=500${baseFilter}`,
			);
			if ((!Array.isArray(sessions) || sessions.length === 0) && normalizedSince) {
				sessions = await supabaseSelectAll(
					`tryon_sessions?user_id=eq.${encodeURIComponent(userId)}&select=*&order=session_start_time.desc&limit=500`,
				);
				sessions = filterAnalyticsRowsSince(sessions, normalizedSince);
			}
			if (Array.isArray(sessions) && sessions.length > 0) {
				const ids = sessions.map((item) => item?.id).filter(Boolean).map((value) => String(value));
				const bySessionMeasurement = new Map();
				for (let index = 0; index < ids.length; index += 100) {
					const chunk = ids.slice(index, index + 100).join(",");
					const rows = await supabaseSelectAll(
						`user_measurements?tryon_session_id=in.(${chunk})&select=*&order=updated_at.desc`,
					).catch(() => []);
					for (const row of rows) {
						const sid = normalize(row?.tryon_session_id || row?.tryonSessionId || "");
						if (sid && !bySessionMeasurement.has(sid)) bySessionMeasurement.set(sid, row);
					}
				}
				const combined = sessions
					.map((sessionRow) => {
						const sid = normalize(sessionRow?.id || "");
						const measurement = bySessionMeasurement.get(sid);
						if (!measurement) return null;
						return {
							...sessionRow,
							...measurement,
							created_at:
								sessionRow?.session_start_time ||
								sessionRow?.created_at ||
								measurement?.created_at ||
								measurement?.updated_at ||
								null,
							user_measurements: JSON.stringify(measurement),
							collection_handle:
								measurement?.collection_handle ||
								measurement?.collectionHandle ||
								"geral",
						};
					})
					.filter(Boolean);
				if (combined.length > 0) return combined;
			}
		} catch (_error) {
			// continue fallback
		}
	}

	// 3) session_analytics by shop_domain (fallback for non-nuvemshop-first stores).
	if (!preferSessionAnalyticsFirst) {
		const rows = await fetchSessionAnalyticsByDomains(
			domainCandidates,
			normalizedSince,
			analyticsUserId,
		);
		if (rows.length > 0) return rows;
	}
	return [];
}

function average(values) {
	const numeric = values.filter((value) => Number.isFinite(value));
	if (numeric.length === 0) return null;
	return numeric.reduce((total, value) => total + value, 0) / numeric.length;
}

function normalizeGender(value) {
	const normalized = String(value || "").toLowerCase().trim();
	if (["male", "masculino", "m", "man", "homem", "h"].includes(normalized)) return "male";
	if (["female", "feminino", "f", "woman", "mulher", "w"].includes(normalized)) return "female";
	return null;
}

function parseJsonObject(value) {
	if (value == null) return null;
	if (typeof value === "object" && !Array.isArray(value)) return value;
	const text = String(value).trim();
	if (!text) return null;
	try {
		const parsed = JSON.parse(text);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
	} catch (_error) {
		return null;
	}
}

function pickRecommendedSize(measurements, session) {
	const raw =
		measurements?.recommended_size ??
		measurements?.recommendedSize ??
		measurements?.recommended_size_label ??
		measurements?.size ??
		measurements?.tamanho ??
		measurements?.selected_size ??
		session?.recommended_size ??
		session?.recommended_size_label ??
		session?.selected_size ??
		null;
	if (raw == null) return null;
	const text = String(raw).trim();
	return text.length > 0 ? text : null;
}

function getMeasurements(session) {
	if (!session) return null;
	let measurements = session.user_measurements || null;
	if (typeof measurements === "string") {
		measurements = parseJsonObject(measurements) || measurements;
	}
	if (!measurements || typeof measurements !== "object") {
		const nested =
			parseJsonObject(session.payload) ||
			parseJsonObject(session.metadata) ||
			parseJsonObject(session.event_data) ||
			parseJsonObject(session.data) ||
			null;
		if (nested && typeof nested === "object") {
			const inner = nested.user_measurements ?? nested.userMeasurements;
			measurements =
				(typeof inner === "string" ? parseJsonObject(inner) : inner) ||
				nested.measurements ||
				nested;
		}
	}
	if (!measurements || typeof measurements !== "object") {
		measurements = {};
	}
	const gender = normalizeGender(
		measurements.gender ?? measurements.genero ?? session.gender ?? session.genero,
	);
	const recommendedSize = pickRecommendedSize(measurements, session);
	return {
		gender,
		height: Number(measurements?.height ?? session.height ?? NaN),
		weight: Number(measurements?.weight ?? session.weight ?? NaN),
		recommendedSize,
		bodyType:
			measurements?.body_type_index ??
			measurements?.bodyType ??
			session.body_type_index ??
			null,
		collectionHandle:
			measurements?.collection_handle ??
			measurements?.collectionHandle ??
			session.collection_handle ??
			"geral",
	};
}

async function getAnalyticsSummary(storeId, storeUrl = "", days = 30) {
	const periodDays = Math.max(1, Math.min(365, Number(days || 30) || 30));
	const since = new Date();
	since.setDate(since.getDate() - periodDays);

	const analyticsContext = await resolveAnalyticsStoreContext(storeId, storeUrl);
	const { shopKey, session, shopRecord, resolvedStoreUrl, domainCandidates } = analyticsContext;

	const rawSessions = await loadSessionAnalytics(
		shopKey,
		storeId,
		since.toISOString(),
		shopRecord,
		resolvedStoreUrl,
		domainCandidates,
	);
	const sessions = await enrichSessionsWithNuvemshopProducts(rawSessions, {
		session,
		nuvemshopApi,
	});

	const genderStats = {
		male: { heights: [], weights: [] },
		female: { heights: [], weights: [] },
	};
	const collectionCount = {};
	const sizeCount = {};
	const bodyTypeCount = {};
	const fitByCollectionGender = {};
	const fitPreferenceCount = {};
	const heatmapCount = {};
	let sessionsWithProfile = 0;
	let sessionsWithRecommendation = 0;
	const sessionDurations = [];

	for (const session of sessions) {
		const measurements = getMeasurements(session);
		if (!measurements.gender) continue;
		sessionsWithProfile += 1;
		if (Number.isFinite(measurements.height)) {
			genderStats[measurements.gender].heights.push(measurements.height);
		}
		if (Number.isFinite(measurements.weight)) {
			genderStats[measurements.gender].weights.push(measurements.weight);
		}
		const collection = String(measurements.collectionHandle || "geral");
		const size = measurements.recommendedSize ? String(measurements.recommendedSize) : null;
		const bodyType = measurements.bodyType != null ? String(measurements.bodyType) : null;
		const fitPreference =
			session?.fit_preference_index ??
			session?.fitPreference ??
			null;
		const mapKey = `${collection}|${measurements.gender}`;
		collectionCount[collection] = (collectionCount[collection] || 0) + 1;
		if (size) {
			sessionsWithRecommendation += 1;
			sizeCount[size] = (sizeCount[size] || 0) + 1;
			const heatKey = `${collection}__${size}`;
			heatmapCount[heatKey] = (heatmapCount[heatKey] || 0) + 1;
		}
		if (bodyType) bodyTypeCount[bodyType] = (bodyTypeCount[bodyType] || 0) + 1;
		if (fitPreference != null) {
			const fitKey = String(Number(fitPreference));
			fitPreferenceCount[fitKey] = (fitPreferenceCount[fitKey] || 0) + 1;
		}

		const startRaw = session?.session_start_time || session?.created_at;
		const endRaw = session?.session_end_time || session?.updated_at;
		if (startRaw && endRaw) {
			const startTime = new Date(startRaw).getTime();
			const endTime = new Date(endRaw).getTime();
			if (
				Number.isFinite(startTime) &&
				Number.isFinite(endTime) &&
				endTime > startTime
			) {
				const durationSeconds = (endTime - startTime) / 1000;
				if (durationSeconds > 0 && durationSeconds <= 7200) {
					sessionDurations.push(durationSeconds);
				}
			}
		}

		if (!fitByCollectionGender[mapKey]) {
			fitByCollectionGender[mapKey] = {
				collection,
				gender: measurements.gender,
				sizes: {},
				fits: {},
				bodyTypes: {},
			};
		}
		if (size) {
			fitByCollectionGender[mapKey].sizes[size] =
				(fitByCollectionGender[mapKey].sizes[size] || 0) + 1;
		}
		if (bodyType) {
			fitByCollectionGender[mapKey].bodyTypes[bodyType] =
				(fitByCollectionGender[mapKey].bodyTypes[bodyType] || 0) + 1;
		}
		if (fitPreference != null) {
			const fitKey = String(Number(fitPreference));
			fitByCollectionGender[mapKey].fits[fitKey] =
				(fitByCollectionGender[mapKey].fits[fitKey] || 0) + 1;
		}
	}

	const totalSessions = sessions.length;
	const usageByCollection = Object.entries(collectionCount)
		.map(([collection, count]) => ({
			collection,
			count,
			percent: totalSessions > 0 ? (count / totalSessions) * 100 : 0,
		}))
		.sort((left, right) => right.count - left.count)
		.slice(0, 5);

	const sizeDistribution = Object.entries(sizeCount)
		.map(([size, count]) => ({
			size,
			count,
			percent: totalSessions > 0 ? (count / totalSessions) * 100 : 0,
		}))
		.sort((left, right) => right.count - left.count)
		.slice(0, 8);

	const bodyTypeDistribution = Object.entries(bodyTypeCount)
		.map(([bodyType, count]) => ({
			bodyType,
			count,
			percent: totalSessions > 0 ? (count / totalSessions) * 100 : 0,
		}))
		.sort((left, right) => right.count - left.count);

	const topRecommendations = Object.values(fitByCollectionGender).map((row) => {
		const topSize = Object.entries(row.sizes).sort((left, right) => right[1] - left[1])[0];
		const topBodyType = Object.entries(row.bodyTypes).sort((left, right) => right[1] - left[1])[0];
		return {
			collection: row.collection,
			gender: row.gender,
			recommendedSize: topSize?.[0] || null,
			bodyType: topBodyType?.[0] || null,
		};
	});

	const byCollectionGender = Object.values(fitByCollectionGender)
		.map((row) => {
			const mostSize = Object.entries(row.sizes).sort((left, right) => right[1] - left[1])[0];
			const mostFit = Object.entries(row.fits).sort((left, right) => right[1] - left[1])[0];
			const mostBodyType = Object.entries(row.bodyTypes).sort((left, right) => right[1] - left[1])[0];
			return {
				collection: row.collection === "geral" ? "Geral" : row.collection,
				gender: row.gender,
				mostSize: mostSize ? { value: mostSize[0], count: mostSize[1] } : null,
				mostFit: mostFit ? { value: mostFit[0], count: mostFit[1] } : null,
				mostBodyType: mostBodyType ? { value: mostBodyType[0], count: mostBodyType[1] } : null,
			};
		})
		.filter((row) => row.mostSize || row.mostFit || row.mostBodyType);

	const heatmapRows = Object.entries(heatmapCount)
		.map(([key, count]) => {
			const [collection, size] = key.split("__");
			return {
				collection: collection === "geral" ? "Geral" : collection,
				size,
				count,
			};
		})
		.sort((left, right) => right.count - left.count)
		.slice(0, 10);

	let attributedOrderIds = [];
	let orderMetrics = {
		ordersBefore: null,
		ordersAfter: 0,
		omafitOrdersAfter: 0,
		omafitRevenueAfter: 0,
		returnsBefore: null,
		returnsAfter: 0,
		conversionBefore: null,
		conversionAfter: null,
		installDate: shopRecord?.created_at || null,
		periodDays,
	};
	try {
		const orderDomainCandidates =
			domainCandidates.length > 0
				? domainCandidates
				: buildAnalyticsDomainCandidates(shopKey, resolvedStoreUrl, shopRecord, session);
		let rows = [];
		for (const candidate of orderDomainCandidates) {
			rows = await supabaseSelectAll(
				`order_analytics_omafit?shop_domain=eq.${encodeURIComponent(candidate)}&select=*`,
			);
			if (rows.length > 0) break;
		}
		if (rows.length > 0) {
			const sinceMs = since.getTime();
			const afterRows = rows.filter((row) => {
				const dateRaw = row?.order_created_at || row?.created_at;
				const time = new Date(dateRaw || "").getTime();
				return Number.isFinite(time) && time >= sinceMs;
			});
			attributedOrderIds = afterRows.map((row) => row?.order_id).filter(Boolean);
			orderMetrics = rows.reduce(
				(accumulator, row) => ({
					...accumulator,
					ordersAfter:
						accumulator.ordersAfter +
						(afterRows.includes(row) ? 1 : 0),
					omafitOrdersAfter:
						accumulator.omafitOrdersAfter +
						(afterRows.includes(row) ? 1 : 0),
					omafitRevenueAfter:
						accumulator.omafitRevenueAfter +
						(afterRows.includes(row) ? Number(row.total ?? row.order_total ?? row.total_price ?? 0) : 0),
					returnsAfter:
						accumulator.returnsAfter +
						(afterRows.includes(row) && (row.is_returned || row.returned) ? 1 : 0),
				}),
				orderMetrics,
			);
			orderMetrics.conversionAfter =
				orderMetrics.ordersAfter > 0
					? ((orderMetrics.ordersAfter - orderMetrics.returnsAfter) / orderMetrics.ordersAfter) * 100
					: null;
		}
	} catch (_error) {
		// keep default values
	}

	if (session && shopRecord?.created_at) {
		try {
			const nuvemMetrics = await fetchOrderMetricsFromNuvemshop({
				session,
				nuvemshopApi,
				installDate: shopRecord.created_at,
				periodDays,
			});
			orderMetrics = {
				...orderMetrics,
				...nuvemMetrics,
				omafitOrdersAfter: orderMetrics.omafitOrdersAfter,
				omafitRevenueAfter: orderMetrics.omafitRevenueAfter,
			};
			orderMetrics.conversionAfter =
				orderMetrics.ordersAfter > 0
					? ((orderMetrics.ordersAfter - orderMetrics.returnsAfter) / orderMetrics.ordersAfter) *
						100
					: orderMetrics.conversionAfter;
		} catch (_error) {
			// keep supabase-only metrics
		}
	}

	const avgSessionSeconds = average(sessionDurations);
	const recommendationCoveragePercent =
		totalSessions > 0 ? (sessionsWithRecommendation / totalSessions) * 100 : null;
	const usage = shopRecord ? toUsageSummary(shopRecord) : toUsageSummary({ plan: "ondemand" });
	const planCost = Number(getPlanDefinition(usage?.plan || "ondemand").monthlyPrice || 0);
	const extraCost = Number(usage?.extraCost || 0) || 0;
	const estimatedCost = planCost + extraCost;
	const estimatedRoiPercent =
		estimatedCost > 0
			? ((Number(orderMetrics.omafitRevenueAfter || 0) - estimatedCost) / estimatedCost) * 100
			: null;
	const avgTicket =
		orderMetrics.omafitOrdersAfter > 0
			? Number(orderMetrics.omafitRevenueAfter || 0) / Number(orderMetrics.omafitOrdersAfter || 1)
			: null;
	const avoidedReturns =
		orderMetrics.returnsBefore != null
			? Math.max(0, Number(orderMetrics.returnsBefore) - Number(orderMetrics.returnsAfter || 0))
			: 0;
	const estimatedCostAvoided =
		avgTicket != null ? avoidedReturns * avgTicket : null;

	const ordersByProduct = await loadNuvemshopOrdersByProduct(attributedOrderIds, {
		session,
		nuvemshopApi,
	});
	const productSummary = buildAnalyticsSummary({
		sessions,
		orderMetrics,
		ordersByProduct,
		periodDays,
		currency: usage?.currency || "BRL",
	});

	return {
		periodDays: productSummary.periodDays,
		kpis: productSummary.kpis,
		productHeatmap: productSummary.productHeatmap,
		topProducts: productSummary.topProducts,
		audienceProfile: productSummary.audienceProfile,
		totalSessions,
		usage,
		avgByGender: {
			male: {
				height: average(genderStats.male.heights),
				weight: average(genderStats.male.weights),
			},
			female: {
				height: average(genderStats.female.heights),
				weight: average(genderStats.female.weights),
			},
		},
		usageByCollection,
		sizeDistribution,
		bodyTypeDistribution,
		topRecommendations,
		orderMetrics,
		byCollectionGender,
		performance: {
			sessionsTotal: totalSessions,
			sessionsWithProfile,
			sessionsWithRecommendation,
			avgSessionSeconds,
			usageByCollection,
		},
		quality: {
			recommendationCoveragePercent,
			tableDivergenceAlert:
				recommendationCoveragePercent != null && recommendationCoveragePercent < 70
					? `Cobertura baixa de recomendacao (${recommendationCoveragePercent.toFixed(1)}%).`
					: "Cobertura saudavel de recomendacoes.",
		},
		intelligence: {
			bodyTypeDistribution,
			sizeDistribution,
			heatmapRows,
		},
		finance: {
			estimatedRoiPercent,
			attributedRevenue: Number(orderMetrics.omafitRevenueAfter || 0),
			estimatedCostAvoided,
		},
		currency: usage?.currency || "BRL",
	};
}

function resolveWhatsappMarketingEnabled(storeRecord, storeId) {
	const plan = String(storeRecord?.plan || "ondemand").toLowerCase();
	const storeKey = storeId ? getCanonicalShopKey(storeId) : null;
	if (isWhatsappPilotRestrictionActive()) {
		return isStoreWhatsappPilotAllowed(storeKey);
	}
	return hasStylistConsultantAccess(plan);
}

function buildAdminContext(storeContext, session, storeRecord) {
	const billing = storeRecord ? toUsageSummary(storeRecord) : toUsageSummary({ plan: "ondemand" });
	return {
		appName: getAppName(),
		supportUrl: getSupportUrl(),
		supportEmail: getSupportEmail(),
		store: {
			id: storeContext.storeId || session?.storeId || storeRecord?.store_id || null,
			url:
				storeContext.storeUrl ||
				normalizeStoreUrl(session?.store?.url || storeRecord?.store_url || storeRecord?.shop_domain || ""),
			name: session?.store?.name || storeRecord?.name || "Loja Nuvemshop",
			currency: session?.store?.currency || storeRecord?.currency || "BRL",
			language: session?.store?.language || storeRecord?.language || "pt",
		},
		auth: {
			connected: Boolean(session?.accessToken || storeRecord?.access_token),
			lastSyncAt: session?.lastSyncAt || storeRecord?.updated_at || null,
			webhooksSyncedAt: session?.webhooksSyncedAt || null,
			scope: String(session?.scope || storeRecord?.scope || ""),
			hasOrdersScope: hasOrdersScope(session?.scope || storeRecord?.scope || ""),
			authUrl: createOAuthAuthorizeUrl(),
		},
		billing: {
			status: String(storeRecord?.billing_status || "inactive").toLowerCase(),
			plan: String(storeRecord?.plan || "ondemand").toLowerCase(),
			mode: String(storeRecord?.billing_mode || getBillingMode()),
			usage: billing,
			plans: getPlanCatalog(storeRecord?.plan || "ondemand"),
			stripe: buildStripeBillingSummary(storeRecord),
			whatsapp_marketing_enabled: resolveWhatsappMarketingEnabled(
				storeRecord,
				storeContext.storeId || session?.storeId || storeRecord?.store_id || null,
			),
		},
	};
}

async function resolveSession(storeId, storeUrl = "") {
	const localSession = getSession(storeId);
	if (localSession?.accessToken) {
		return localSession;
	}
	if (!storeId) return localSession;

	const storeRecord = await loadLegacyShopRecord(storeId, storeUrl);
	const recoveredFromStoreRecord = buildSessionFromStoreRecord(storeId, storeRecord);
	const credentialRecord = recoveredFromStoreRecord?.accessToken
		? null
		: await loadNuvemshopCredential(storeId);
	const recoveredSession =
		recoveredFromStoreRecord ||
		buildSessionFromNuvemshopCredential(storeId, credentialRecord, storeUrl, storeRecord);
	if (!recoveredSession?.accessToken) {
		return localSession;
	}

	persistSession(recoveredSession);
	return recoveredSession;
}

async function handleApi(req, res, reqUrl) {
	const method = req.method || "GET";
	const pathname = reqUrl.pathname;
	const storeContext = getRequestStoreContext(reqUrl, req);
	let session = await resolveSession(storeContext.storeId, storeContext.storeUrl);

	if (isAdminApiRoute(pathname, method)) {
		const adminAuth = authorizeAdminRequest({
			authorizationHeader: req.headers.authorization,
			requestedStoreId: storeContext.storeId,
			secrets: getNuvemshopSessionSecrets(),
		});
		if (!adminAuth.ok) {
			sendJson(res, adminAuth.status, { error: adminAuth.error });
			return true;
		}
		storeContext.storeId = adminAuth.storeId;
		storeContext.shopKey = getCanonicalShopKey(adminAuth.storeId);
		session = await resolveSession(adminAuth.storeId, "");
		storeContext.storeUrl = normalizeStoreUrl(session?.store?.url || "");
	}

	if (pathname === "/api/health") {
		const supabaseConfig = getSupabaseConfig();
		sendJson(res, 200, {
			ok: true,
			app: getAppName(),
			hasSupabase: Boolean(supabaseConfig),
			hasOAuthConfig: Boolean(
				process.env.NUVEMSHOP_APP_ID &&
					(process.env.NUVEMSHOP_CLIENT_SECRET || process.env.NUVEMSHOP_APP_SECRET),
			),
			widgetUrl: getWidgetBaseUrl(req),
		});
		return true;
	}

	if (pathname === "/api/homologacao/readiness") {
		const storeId = storeContext.storeId;
		const storeUrl =
			storeContext.storeUrl || reqUrl.searchParams.get("store_url") || "";
		const storeTheme = reqUrl.searchParams.get("theme") || "Morelia";
		const baseUrl = getPublicBaseUrl(req).replace(/\/+$/, "");
		const supabaseConfig = getSupabaseConfig();
		const health = {
			ok: true,
			hasSupabase: Boolean(supabaseConfig),
			hasOAuthConfig: Boolean(
				process.env.NUVEMSHOP_APP_ID &&
					(process.env.NUVEMSHOP_CLIENT_SECRET || process.env.NUVEMSHOP_APP_SECRET),
			),
		};
		let billingSnapshot = null;
		try {
			billingSnapshot = await buildBillingDebugSnapshot(storeId, storeUrl);
		} catch (_error) {
			billingSnapshot = null;
		}
		let widgetConfig = null;
		let widgetConfigError = null;
		try {
			widgetConfig = await fetchStorefrontWidgetConfig(baseUrl, storeId, storeUrl, storeTheme);
		} catch (error) {
			widgetConfigError = String(error?.message || "widget_config_failed");
		}
		sendJson(
			res,
			200,
			buildHomologacaoReadinessReport({
				baseUrl,
				storeId,
				storeUrl,
				storeTheme,
				health,
				billingSnapshot,
				widgetConfig,
				widgetConfigError,
			}),
		);
		return true;
	}

	if (pathname === "/api/config") {
		sendJson(res, 200, {
			appName: getAppName(),
			appId: getNuvemshopAppId(),
			widgetUrl: getWidgetBaseUrl(req),
			supportUrl: getSupportUrl(),
			supportEmail: getSupportEmail(),
			authUrl: createOAuthAuthorizeUrl(),
		});
		return true;
	}

	if (pathname === "/api/admin/context") {
		let storeRecord = storeContext.storeId
			? await loadLegacyShopRecord(storeContext.storeId, storeContext.storeUrl)
			: null;
		if (!storeRecord && session?.accessToken && storeContext.storeId) {
			try {
				const storeData = await fetchStoreInfo(session);
				storeRecord = await upsertStoreRecord(session, storeData);
			} catch (_error) {
				// Admin still loads; user can use Sincronizar loja manually.
			}
		}
		const adminContext = buildAdminContext(storeContext, session, storeRecord);
		if (adminContext.billing?.stripe?.subscriptionId) {
			adminContext.billing.stripe.billingInterval =
				await resolveStoreBillingInterval(storeRecord);
		}
		adminContext.privacy = {
			dataRequests: await loadPrivacyDataRequests(storeContext.storeId),
		};
		sendJson(res, 200, adminContext);
		return true;
	}

	if (pathname === "/api/admin/sync" && method === "POST") {
		if (!session) {
			sendJson(res, 404, { error: "Loja nao autenticada com a Nuvemshop." });
			return true;
		}
		const storeData = await fetchStoreInfo(session);
		const normalizedSession = persistSession({
			...session,
			store: {
				id: String(storeData.id),
				name: toLocalizedValue(storeData.name, storeData.admin_language || "pt"),
				url: normalizeStoreUrl(storeData.original_domain || storeData.domains?.[0] || ""),
				language: storeData.admin_language || storeData.main_language || "pt",
				currency: storeData.main_currency || "BRL",
				country: storeData.country || "",
			},
			lastSyncAt: new Date().toISOString(),
		});
		await saveNuvemshopCredential(normalizedSession, storeData);
		const row = await upsertStoreRecord(normalizedSession, storeData);
		const webhookSync = await ensureWebhooks(normalizedSession, req).catch((error) => ({
			skipped: true,
			reason: String(error?.message || "webhook_sync_failed"),
		}));
		const syncedSession =
			webhookSync?.session ||
			persistSession({
				...normalizedSession,
				webhooksSyncedAt: webhookSync?.skipped
					? normalizedSession.webhooksSyncedAt || null
					: new Date().toISOString(),
			}) ||
			normalizedSession;
		if (syncedSession?.accessToken) {
			await saveNuvemshopCredential(syncedSession, storeData).catch(() => null);
		}
		await reactivateWidgetKeysForStore(
			syncedSession.storeId,
			syncedSession.store?.url || "",
		).catch(() => null);
		sendJson(res, 200, {
			ok: true,
			session: toPublicSession(syncedSession),
			store: omitCredentialFields(row || storeData),
			webhookSync,
		});
		return true;
	}

	if (pathname === "/api/products") {
		if (!session) {
			sendJson(res, 200, { products: [] });
			return true;
		}
		if (!(await ensureAdminBillingActive(storeContext.storeId, storeContext.storeUrl, res))) {
			return true;
		}
		try {
			const allProducts = await listStoreProducts(session, nuvemshopApi);
			const q = String(reqUrl.searchParams.get("q") || "").trim().toLowerCase();
			const products = q
				? allProducts.filter(
						(p) =>
							String(p.title || "").toLowerCase().includes(q) ||
							String(p.handle || "").toLowerCase().includes(q) ||
							String(p.id || "").toLowerCase().includes(q),
				  )
				: allProducts;
			sendJson(res, 200, { products });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel carregar produtos." });
		}
		return true;
	}

	if (pathname === "/api/widget-keys/reactivate" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		const results = await reactivateWidgetKeysForStore(
			storeContext.storeId,
			storeContext.storeUrl,
		);
		sendJson(res, 200, { ok: true, results });
		return true;
	}

	if (pathname === "/api/widget/catalog-search" && method === "POST") {
		try {
			const payload = await readJsonBody(req);
			const shopDomain = String(payload.shop_domain || storeContext.shopKey || "").trim();
			const publicId = String(payload.public_id || "").trim();
			const auth = verifyCatalogSearchSignature(payload, {
				shopDomain,
				publicId,
				timestamp: payload.timestamp,
				signature: payload.signature,
			});
			if (!auth.ok) {
				sendJson(res, 401, { error: "unauthorized", candidates: [], reason: auth.reason });
				return true;
			}
			const boundStore = resolveCatalogStoreId(shopDomain, storeContext.storeId);
			if (!boundStore.ok) {
				sendJson(res, 403, { error: "store_mismatch", candidates: [] });
				return true;
			}
			if (boundStore.storeId) {
				storeContext.storeId = boundStore.storeId;
				storeContext.shopKey = getCanonicalShopKey(boundStore.storeId);
				storeContext.storeUrl = "";
			}
			const widgetSession = await resolveSession(storeContext.storeId, storeContext.storeUrl);
			if (!widgetSession) {
				sendJson(res, 400, { error: "no_session", candidates: [] });
				return true;
			}
			const shopRecord = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			).catch(() => null);
			const plan = normalizePlanId(shopRecord?.plan || "ondemand");
			if (!hasStylistConsultantAccess(plan)) {
				sendJson(res, 403, { error: "plan_required", candidates: [] });
				return true;
			}
			const searchResult = await searchCatalogCandidates(widgetSession, nuvemshopApi, payload);
			sendJson(res, 200, {
				candidates: searchResult.candidates,
				style_match_status: searchResult.style_match_status,
				effective_style_intent: searchResult.effective_style_intent,
				anchor_slot: searchResult.anchor_slot,
				error: null,
			});
		} catch (error) {
			sendJson(res, 500, { error: error.message || "catalog_search_failed", candidates: [] });
		}
		return true;
	}

	if (pathname === "/api/widget/product-by-handle" && method === "GET") {
		try {
			const shopDomain = String(
				reqUrl.searchParams.get("shop_domain") || storeContext.shopKey || "",
			).trim();
			const publicId = String(reqUrl.searchParams.get("public_id") || "").trim();
			const handle = String(reqUrl.searchParams.get("handle") || "").trim();
			const auth = verifyProductByHandleSignature({
				shopDomain,
				publicId,
				handle,
				timestamp: reqUrl.searchParams.get("timestamp"),
				signature: reqUrl.searchParams.get("signature"),
			});
			if (!auth.ok) {
				sendJson(res, 401, { error: "unauthorized", product: null, reason: auth.reason });
				return true;
			}
			const boundStore = resolveCatalogStoreId(shopDomain, storeContext.storeId);
			if (!boundStore.ok) {
				sendJson(res, 403, { error: "store_mismatch", product: null });
				return true;
			}
			if (boundStore.storeId) {
				storeContext.storeId = boundStore.storeId;
				storeContext.shopKey = getCanonicalShopKey(boundStore.storeId);
				storeContext.storeUrl = "";
			}
			const widgetSession = await resolveSession(storeContext.storeId, storeContext.storeUrl);
			if (!widgetSession) {
				sendJson(res, 400, { error: "no_session", product: null });
				return true;
			}
			const result = await getCatalogProductByHandle(widgetSession, nuvemshopApi, handle);
			sendJson(res, 200, {
				product: result?.product || null,
				error: result?.product ? null : "not_found",
			});
		} catch (error) {
			sendJson(res, 500, { error: error.message || "product_lookup_failed", product: null });
		}
		return true;
	}

	if (pathname === "/api/widget/email-capture" && method === "POST") {
		try {
			const payload = await readJsonBody(req);
			const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
			const ip = forwarded || req.socket?.remoteAddress || "";
			const result = await handleEmailCapture(payload, {
				ip,
				deps: {
					async findWidgetKey(publicId) {
						return supabaseSelectFirst(
							`widget_keys?public_id=eq.${encodeURIComponent(publicId)}&select=public_id,shop_domain,domain,is_active&limit=1`,
						);
					},
					async resolveShopForPublicId(row) {
						const candidates = [row?.shop_domain, row?.domain].map((v) => String(v || "").trim());
						const direct = candidates.find((v) => /^nuvemshop\/\d+$/.test(v));
						if (direct) return direct;
						return "";
					},
					async isCaptureEnabled(shop) {
						const settings = await getReengagementSettings(shop).catch(() => null);
						return settings?.captureEmailEnabled !== false;
					},
					async getConnection(shop) {
						return supabaseSelectFirst(
							`shop_klaviyo_connections?shop_domain=eq.${encodeURIComponent(shop)}&select=shop_domain,private_api_key,list_id,enabled&limit=1`,
						);
					},
					async countRecentLeads(shop, sinceIso) {
						const rows = await supabaseSelectAll(
							`widget_email_leads?shop_domain=eq.${encodeURIComponent(shop)}&created_at=gte.${encodeURIComponent(sinceIso)}&select=id&limit=21`,
						);
						return Array.isArray(rows) ? rows.length : 0;
					},
					async findLead(shop, email, handle) {
						return supabaseSelectFirst(
							`widget_email_leads?shop_domain=eq.${encodeURIComponent(shop)}&email=eq.${encodeURIComponent(email)}&product_handle=eq.${encodeURIComponent(handle)}&select=id,klaviyo_status,updated_at&limit=1`,
						);
					},
					async findTryonSessionById(id) {
						return supabaseSelectFirst(
							`tryon_sessions?id=eq.${encodeURIComponent(id)}&select=id,public_id,created_at,fashn_prediction_id&limit=1`,
						);
					},
					async findTryonSessionByPrediction(predictionId) {
						return supabaseSelectFirst(
							`tryon_sessions?fashn_prediction_id=eq.${encodeURIComponent(predictionId)}&select=id,public_id,created_at,fashn_prediction_id&limit=1`,
						);
					},
					async findLeadBySession(sessionId) {
						try {
							return await supabaseSelectFirst(
								`widget_email_leads?tryon_session_id=eq.${encodeURIComponent(sessionId)}&select=id&limit=1`,
							);
						} catch {
							return null;
						}
					},
					async saveLead(lead) {
						try {
							await supabaseUpsert("widget_email_leads", lead, {
								onConflict: "shop_domain,email,product_handle",
							});
						} catch (error) {
							const message = String(error?.message || "");
							if (/tryon_session_id/i.test(message) && /column|schema cache/i.test(message)) {
								const { tryon_session_id, ...rest } = lead;
								await supabaseUpsert("widget_email_leads", rest, {
									onConflict: "shop_domain,email,product_handle",
								});
								return;
							}
							if (/duplicate|unique/i.test(message)) {
								throw Object.assign(new Error("session_used"), { code: "session_used" });
							}
							throw error;
						}
					},
				},
			});
			sendJson(res, result.status, result.body);
		} catch {
			sendJson(res, 500, { ok: false, error: "save_failed" });
		}
		return true;
	}

	if (pathname === "/api/widget/suggestion-events" && method === "POST") {
		try {
			const payload = await readJsonBody(req);
			const shopDomain = String(payload.shop_domain || storeContext.shopKey || "").trim();
			const publicId = String(payload.public_id || "").trim();
			const auth = verifySuggestionEventSignature(payload, {
				shopDomain,
				publicId,
				timestamp: payload.timestamp,
				signature: payload.signature,
			});
			if (!auth.ok) {
				sendJson(res, 401, { ok: false, error: "unauthorized", reason: auth.reason });
				return true;
			}
			const result = await recordSuggestionEvent(supabaseUpsert, shopDomain, payload);
			sendJson(res, 200, result);
		} catch (error) {
			sendJson(res, 500, { ok: false, error: error.message || "suggestion_event_failed" });
		}
		return true;
	}

	if (pathname === "/api/analytics/orders") {
		if (!session || !storeContext.storeId) {
			sendJson(res, 200, {
				ordersBefore: null,
				ordersAfter: 0,
				returnsBefore: null,
				returnsAfter: 0,
				conversionBefore: null,
				conversionAfter: null,
				omafitOrdersAfter: 0,
				omafitRevenueAfter: 0,
			});
			return true;
		}
		try {
			const shopRecord = await loadLegacyShopRecord(storeContext.storeId, storeContext.storeUrl);
			const metrics = await fetchOrderMetricsFromNuvemshop({
				session,
				nuvemshopApi,
				installDate: shopRecord?.created_at,
				periodDays: reqUrl.searchParams.get("period") || 30,
			});
			sendJson(res, 200, metrics);
		} catch (error) {
			sendJson(res, 500, { error: error.message || "analytics_orders_failed" });
		}
		return true;
	}

	if (pathname === "/api/collections") {
		if (!session) {
			sendJson(res, 200, { collections: [] });
			return true;
		}
		try {
			const collections = await listCategories(session);
			sendJson(res, 200, { collections });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel carregar categorias." });
		}
		return true;
	}

	if (pathname === "/api/whatsapp/bill-pending" && method === "POST") {
		const cronSecret =
			process.env.WHATSAPP_BILLING_CRON_SECRET ||
			process.env.WHATSAPP_CRON_SECRET ||
			"";
		const cronAuth = isCronRequestAuthorized(cronSecret, req.headers.authorization);
		if (!cronAuth.ok) {
			sendJson(res, cronAuth.status, { error: cronAuth.error });
			return true;
		}

		try {
			const payload = await readJsonBody(req);
			const storeKey = payload?.storeKey || payload?.shopDomain || null;
			const { processPendingWhatsappMessageBilling } = await import(
				"./lib/whatsapp-message-billing.js"
			);
			const result = await processPendingWhatsappMessageBilling({
				supabaseRequest,
				storeKey: storeKey ? String(storeKey).trim() : null,
			});
			sendJson(res, 200, { success: true, ...result });
		} catch (error) {
			console.error("[api.whatsapp.bill-pending]", error);
			sendJson(res, 500, {
				success: false,
				error: error instanceof Error ? error.message : "billing_failed",
			});
		}
		return true;
	}

	if (pathname === "/api/whatsapp/catalog-products" && (method === "GET" || method === "POST")) {
		let bodyText = "";
		let payload = {};
		if (method === "POST") {
			const rawBuf = await readRequestBody(req);
			bodyText = rawBuf.length ? rawBuf.toString("utf8") : "";
			try {
				payload = bodyText ? JSON.parse(bodyText) : {};
			} catch {
				sendJson(res, 400, { error: "Invalid JSON" });
				return true;
			}
		} else {
			const handlesParam = String(reqUrl.searchParams.get("collection_handles") || "").trim();
			payload = {
				collection_handles: handlesParam ? handlesParam.split(",").map((s) => s.trim()).filter(Boolean) : [],
				limit: reqUrl.searchParams.get("limit") || undefined,
				q: reqUrl.searchParams.get("q") || reqUrl.searchParams.get("query") || "",
			};
		}

		// Allow either HMAC server-to-server call from whatsapp-admin edge function or authenticated admin session
		const hasProxySig = Boolean(req.headers["x-omafit-proxy-signature"]);
		let targetStoreId = "";
		let targetStoreKey = "";
		if (hasProxySig) {
			const auth = verifyWhatsappProxyRequest({
				method: "POST",
				pathname: "/api/whatsapp/catalog-products",
				bodyText,
				headers: req.headers,
			});
			if (!auth.ok) {
				sendJson(res, auth.status, { error: auth.error });
				return true;
			}
			if (auth.store.store_platform !== "nuvemshop") {
				sendJson(res, 400, { error: "Nuvemshop only" });
				return true;
			}
			targetStoreKey = auth.store.store_key;
			targetStoreId = String(targetStoreKey).replace(/^nuvemshop\//i, "").trim();
		} else {
			if (!session || !storeContext.storeId) {
				sendJson(res, 401, { error: "unauthorized" });
				return true;
			}
			targetStoreId = String(storeContext.storeId);
			targetStoreKey = getCanonicalShopKey(storeContext.storeId);
		}

		const handles = (Array.isArray(payload.collection_handles) ? payload.collection_handles : [])
			.map((h) => String(h || "").trim())
			.filter(Boolean);
		if (hasProxySig && !handles.length) {
			sendJson(res, 400, { error: "collection_handles is required" });
			return true;
		}

		const storeSession =
			(!hasProxySig && session) || (await resolveSession(targetStoreId, storeContext.storeUrl));
		if (!storeSession) {
			sendJson(res, 503, { error: "no_nuvemshop_session" });
			return true;
		}

		try {
			const allProducts = await listStoreProducts(storeSession, nuvemshopApi);
			const products = selectWhatsappCampaignCatalogProducts(allProducts, handles, {
				storeUrl: storeSession.storeUrl || storeContext.storeUrl || "",
				limit: payload.limit,
				query: payload.q || payload.query || "",
			});
			sendJson(res, 200, { products, shop: targetStoreKey });
		} catch (error) {
			sendJson(res, 500, { error: error?.message || "catalog_fetch_failed" });
		}
		return true;
	}

	if (pathname.startsWith("/api/whatsapp/")) {
		if (!session || !storeContext.storeId) {
			sendJson(res, 401, { error: "unauthorized" });
			return true;
		}
		const shopRecord = await loadLegacyShopRecord(storeContext.storeId, storeContext.storeUrl);
		const storeKey = getCanonicalShopKey(storeContext.storeId);
		const allowed = isWhatsappPilotRestrictionActive()
			? isStoreWhatsappPilotAllowed(storeKey)
			: hasStylistConsultantAccess(normalizePlanId(shopRecord?.plan || "ondemand"));
		if (!allowed) {
			sendJson(res, 403, {
				error: "plan_required",
				hint: whatsappMarketingAccessDeniedHint(),
			});
			return true;
		}
		try {
			const subPath = pathname.replace(/^\/api\/whatsapp\/?/, "") || "connection";
			let bodyText = null;
			if (method !== "GET" && method !== "HEAD") {
				const payload = await readJsonBody(req);
				bodyText = payload != null ? JSON.stringify(payload) : "";
			}
			const { status, json } = await forwardWhatsappAdminRequest({
				storeKey: getCanonicalShopKey(storeContext.storeId),
				method,
				pathname: `/${subPath}`,
				body: bodyText,
			});
			sendJson(res, status, json);
		} catch (error) {
			sendJson(res, 500, { error: error.message || "whatsapp_proxy_failed" });
		}
		return true;
	}

	if (pathname === "/api/reengagement/auto-dispatch" && method === "POST") {
		return handleAutoDispatchRequest({ req, res, reqUrl, sendJson, readJsonBody });
	}

	if (pathname === "/api/reengagement" || pathname.startsWith("/api/reengagement/")) {
		if (!session || !storeContext.storeId) {
			sendJson(res, 401, { error: "unauthorized" });
			return true;
		}
		const shopRecord = await loadLegacyShopRecord(storeContext.storeId, storeContext.storeUrl);
		const storeKey = getCanonicalShopKey(storeContext.storeId);
		const allowed = isWhatsappPilotRestrictionActive()
			? isStoreWhatsappPilotAllowed(storeKey)
			: hasStylistConsultantAccess(normalizePlanId(shopRecord?.plan || "ondemand"));
		if (!allowed) {
			sendJson(res, 403, {
				error: "plan_required",
				hint: whatsappMarketingAccessDeniedHint(),
			});
			return true;
		}
		try {
			if (pathname === "/api/reengagement/klaviyo" || pathname === "/api/reengagement/klaviyo/test") {
				const result = await handleKlaviyoAdminRequest({
					method,
					pathname,
					storeKey,
					readBody: () => readJsonBody(req),
				});
				sendJson(res, result.status, result.body);
				return true;
			}
			if (method === "GET" && (pathname === "/api/reengagement" || pathname === "/api/reengagement/state")) {
				const periodDays = reqUrl.searchParams.get("period") || "30";
				const statusFilter = reqUrl.searchParams.get("status") || "all";
				const state = await getReengagementAdminState(storeKey, {
					periodDays: periodDays === "all" ? "all" : Number(periodDays) || 30,
					status: statusFilter,
				});
				sendJson(res, 200, state);
				return true;
			}
			if (method === "POST" && pathname === "/api/reengagement/settings") {
				const payload = (await readJsonBody(req)) || {};
				const result = await saveReengagementSettings(storeKey, payload);
				storefrontCache.invalidateStore(storeContext.storeId);
				sendJson(res, result.ok ? 200 : 400, result);
				return true;
			}
			if (method === "POST" && pathname === "/api/reengagement/send") {
				const payload = (await readJsonBody(req)) || {};
				const result = await sendManualReengagement({
					storeKey,
					abandonedTryonId: String(payload.abandonedTryonId || ""),
					channel: String(payload.channel || "whatsapp"),
					deliveryMode: String(payload.deliveryMode || "manual"),
					subject: String(payload.subject || ""),
					message: String(payload.message || ""),
					couponCode: String(payload.couponCode || ""),
					confirmResend: Boolean(payload.confirmResend),
					sentBy: storeKey,
					appUrl: String(process.env.APP_URL || `${req.headers["x-forwarded-proto"] || "https"}://${req.headers.host || ""}`).replace(/\/$/, ""),
				});
				sendJson(res, result.ok ? 200 : 400, result);
				return true;
			}
			sendJson(res, 404, { error: "not_found" });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "reengagement_failed" });
		}
		return true;
	}

	if (pathname === "/api/widget-config") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		if (method === "GET") {
			const shopRecord = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			).catch(() => null);
			const planId = normalizePlanId(shopRecord?.plan || "ondemand");
			const config = await getWidgetConfig(storeContext.storeId);
			sendJson(res, 200, {
				config: normalizeWidgetConfigForClient(config || {}, planId),
			});
			return true;
		}
		if (method === "POST") {
			try {
				const payload = await readJsonBody(req);
				const config = await saveWidgetConfig(
					storeContext.storeId,
					payload,
					storeContext.storeUrl,
				);
				sendJson(res, 200, { config });
			} catch (error) {
				sendJson(res, 500, { error: error.message || "Nao foi possivel salvar a configuracao." });
			}
			return true;
		}
	}

	if (pathname === "/api/widget/hero-background-upload" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		try {
			const rawBody = await readRequestBody(req);
			const contentType = req.headers["content-type"] || "";
			const request = new Request("http://localhost/api/widget/hero-background-upload", {
				method: "POST",
				headers: { "Content-Type": contentType },
				body: rawBody,
			});
			const formData = await request.formData();
			const file = formData.get("file");
			if (!(file instanceof File)) {
				sendJson(res, 400, { error: "Arquivo de fundo nao enviado." });
				return true;
			}
			if (!file.type.startsWith("image/")) {
				sendJson(res, 400, { error: "Formato invalido. Use uma imagem." });
				return true;
			}
			if (file.size > 2 * 1024 * 1024) {
				sendJson(res, 400, { error: "Arquivo muito grande. Limite de 2MB." });
				return true;
			}
			const config = getSupabaseConfig();
			if (!config) {
				sendJson(res, 500, { error: "Supabase nao configurado para upload." });
				return true;
			}
			const bucket = "widget-assets";
			await ensureStorageBucket(bucket);
			const fileBuffer = Buffer.from(await file.arrayBuffer());
			let optimized;
			try {
				optimized = await optimizeWidgetUploadImage(fileBuffer, {
					kind: "hero",
					contentType: file.type,
				});
			} catch (err) {
				if (err instanceof InvalidWidgetImageError) {
					sendJson(res, 400, { error: "Imagem de fundo invalida ou corrompida." });
					return true;
				}
				throw err;
			}
			const objectPath = `nuvemshop/${encodeURIComponent(
				storeContext.storeId,
			)}/hero-bg-${Date.now()}.${optimized.extension}`;
			const uploadResponse = await supabaseStorageRequest(
				`object/${bucket}/${objectPath}`,
				{
					method: "POST",
					headers: {
						"Content-Type": optimized.contentType,
						"cache-control": WIDGET_UPLOAD_CACHE_CONTROL,
						"x-upsert": "true",
					},
					body: optimized.buffer,
				},
			);
			if (!uploadResponse.ok) {
				const text = await uploadResponse.text().catch(() => "");
				sendJson(res, 500, {
					error:
						parseSupabaseError(text)?.message || "Nao foi possivel enviar a imagem de fundo.",
				});
				return true;
			}
			const publicUrl = `${config.url}/storage/v1/object/public/${bucket}/${objectPath}`;
			sendJson(res, 200, { ok: true, url: publicUrl });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel enviar a imagem de fundo." });
		}
		return true;
	}

	if (pathname === "/api/widget/logo-upload" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		try {
			const rawBody = await readRequestBody(req);
			const contentType = req.headers["content-type"] || "";
			const request = new Request("http://localhost/api/widget/logo-upload", {
				method: "POST",
				headers: { "Content-Type": contentType },
				body: rawBody,
			});
			const formData = await request.formData();
			const file = formData.get("file");
			if (!(file instanceof File)) {
				sendJson(res, 400, { error: "Arquivo de logo nao enviado." });
				return true;
			}
			const acceptedMime = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
			if (!acceptedMime.includes(file.type)) {
				sendJson(res, 400, { error: "Formato invalido. Use PNG, JPG, WEBP ou SVG." });
				return true;
			}
			if (file.size > 5 * 1024 * 1024) {
				sendJson(res, 400, { error: "Arquivo muito grande. Limite de 5MB." });
				return true;
			}
			const config = getSupabaseConfig();
			if (!config) {
				sendJson(res, 500, { error: "Supabase nao configurado para upload de logo." });
				return true;
			}
			const bucket = "widget-assets";
			await ensureStorageBucket(bucket);
			const fileBuffer = Buffer.from(await file.arrayBuffer());
			let optimized;
			try {
				optimized = await optimizeWidgetUploadImage(fileBuffer, {
					kind: "logo",
					contentType: file.type,
				});
			} catch (err) {
				if (err instanceof InvalidWidgetImageError) {
					sendJson(res, 400, { error: "Imagem de logo invalida ou corrompida." });
					return true;
				}
				throw err;
			}
			const objectPath = `nuvemshop/${encodeURIComponent(
				storeContext.storeId,
			)}/logo-${Date.now()}.${optimized.extension}`;
			const uploadResponse = await supabaseStorageRequest(
				`object/${bucket}/${objectPath}`,
				{
					method: "POST",
					headers: {
						"Content-Type": optimized.contentType,
						"cache-control": WIDGET_UPLOAD_CACHE_CONTROL,
						"x-upsert": "true",
					},
					body: optimized.buffer,
				},
			);
			if (!uploadResponse.ok) {
				const text = await uploadResponse.text().catch(() => "");
				sendJson(res, 500, {
					error:
						parseSupabaseError(text)?.message || "Nao foi possivel enviar o logo para o storage.",
				});
				return true;
			}
			const publicUrl = `${config.url}/storage/v1/object/public/${bucket}/${objectPath}`;
			sendJson(res, 200, { ok: true, url: publicUrl });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel enviar o logo." });
		}
		return true;
	}

	if (pathname === "/api/storefront/product-categories") {
		const productId = String(reqUrl.searchParams.get("product_id") || "").trim();
		const productHandle = String(reqUrl.searchParams.get("product_handle") || "").trim();
		if (!storeContext.storeId || (!productId && !productHandle)) {
			sendJson(res, 400, { error: "store_id and product_id or product_handle are required", category_ids: [] });
			return true;
		}
		try {
			const cacheKey = `product-categories:${storeContext.storeId}:${productId}:${productHandle}`;
			const { value: payload, status: cacheStatus } = await storefrontCache.getOrLoad(
				storeContext.storeId,
				cacheKey,
				async () => {
					const widgetSession = await resolveSession(storeContext.storeId, storeContext.storeUrl);
					if (!widgetSession) {
						return { category_ids: [], category_handles: [], category_tokens: [] };
					}
					let refs = productId
						? await getProductCategoryRefsById(widgetSession, nuvemshopApi, productId)
						: { category_ids: [], category_handles: [], category_tokens: [] };
					if (refs.category_tokens.length === 0 && productHandle) {
						refs = await getProductCategoryRefsByHandle(
							widgetSession,
							nuvemshopApi,
							productHandle,
						);
					}
					return {
						category_ids: refs.category_ids,
						category_handles: refs.category_handles,
						category_tokens: refs.category_tokens,
					};
				},
			);
			sendJson(res, 200, payload, {
				"Cache-Control": STOREFRONT_CACHE_CONTROL,
				"X-Omafit-Cache": cacheStatus,
			});
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "product_categories_failed",
				category_ids: [],
			});
		}
		return true;
	}

	if (pathname === "/api/storefront/widget-config") {
		const theme = reqUrl.searchParams.get("theme");
		const storefront_sdk_enabled = resolveStorefrontSdkEnabledForStore(
			theme,
			storeContext.storeId,
		);
		if (!storeContext.storeId) {
			sendJson(res, 200, {
				config: null,
				widgetUrl: getWidgetBaseUrl(req),
				publicId: "",
				storefront_sdk_enabled: false,
				footwear_collection_handles: [],
				size_charts_count: 0,
				footwear_rows_count: 0,
				footwear_rows_missing_handle: false,
			});
			return true;
		}
		const widgetBaseUrl = getWidgetBaseUrl(req);
		const cacheKey = `widget-config:${storeContext.storeId}:${String(theme || "")}:${widgetBaseUrl}`;
		const { value: payload, status: cacheStatus } = await storefrontCache.getOrLoad(
			storeContext.storeId,
			cacheKey,
			async () => {
				const config = await getWidgetConfig(storeContext.storeId);
				const charts = await getSizeCharts(storeContext.storeId);
				const footwear_collection_handles = listFootwearCollectionHandles(charts);
				const size_charts_count = Array.isArray(charts) ? charts.length : 0;
				const footwear_rows_count = countFootwearSizeChartRows(charts);
				const footwear_rows_missing_handle =
					footwear_rows_count > 0 && footwear_collection_handles.length === 0;
				const resolvedStoreUrl =
					storeContext.storeUrl ||
					normalizeStoreUrl(session?.store?.url || session?.store?.domain || "");
				const shopRecord = await loadLegacyShopRecord(storeContext.storeId, resolvedStoreUrl).catch(
					() => null,
				);
				const billingPlan = normalizePlanId(shopRecord?.plan || "ondemand");
				const widgetKey = await findWidgetKeyByShopDomain(
					getCanonicalShopKey(storeContext.storeId),
				).catch(() => null);
				const widgetActive = widgetKey?.is_active !== false;
				const publicId = widgetActive
					? await resolveWidgetPublicId(storeContext.storeId, resolvedStoreUrl)
					: "";
				const normalizedConfig = normalizeWidgetConfigForClient(config, billingPlan);
				const excludedCollections = session
					? await expandExcludedCategoryTokens(session, normalizedConfig.excluded_collections)
					: normalizedConfig.excluded_collections;
				const reengSettings = await getReengagementSettings(
					getCanonicalShopKey(storeContext.storeId),
				).catch(() => null);
				const captureEmailEnabled = reengSettings?.captureEmailEnabled !== false;
				const captureWhatsappEnabled = reengSettings?.captureWhatsappEnabled !== false;
				return {
					config: {
						...(config || {}),
						...normalizedConfig,
						excluded_collections: excludedCollections,
						widget_enabled: widgetActive && config?.widget_enabled !== false,
						tryon_layout: config?.tryon_layout || "default",
						tryon_enabled: config?.tryon_enabled !== false,
						font_mode: normalizeWidgetFontMode(config?.font_mode),
						captureEmailEnabled,
						captureWhatsappEnabled,
						capture_email_enabled: captureEmailEnabled,
						capture_whatsapp_enabled: captureWhatsappEnabled,
					},
					captureEmailEnabled,
					captureWhatsappEnabled,
					widgetUrl: widgetBaseUrl,
					publicId,
					storefront_sdk_enabled,
					billing_plan: billingPlan,
					stylist_mode_enabled: hasStylistConsultantAccess(billingPlan),
					hero_layout_enabled: hasGrowthPlusPlan(billingPlan),
					footwear_collection_handles,
					size_charts_count,
					footwear_rows_count,
					footwear_rows_missing_handle,
				};
			},
		);
		sendJson(res, 200, payload, {
			"Cache-Control": STOREFRONT_CACHE_CONTROL,
			"X-Omafit-Cache": cacheStatus,
		});
		return true;
	}

	if (pathname === "/api/size-charts") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		if (method === "GET") {
			const charts = await getSizeCharts(storeContext.storeId);
			sendJson(res, 200, { charts });
			return true;
		}
		if (method === "POST") {
			if (!(await ensureAdminBillingActive(storeContext.storeId, storeContext.storeUrl, res))) {
				return true;
			}
			try {
				const payload = await readJsonBody(req);
				const charts = await saveSizeCharts(storeContext.storeId, payload.charts || []);
				sendJson(res, 200, { ok: true, charts });
			} catch (error) {
				sendJson(res, 500, { error: error.message || "Nao foi possivel salvar as tabelas." });
			}
			return true;
		}
	}

	if (pathname === "/api/widget/tryon" && method === "POST") {
		let tryonDebug = null;
		try {
			const rawBody = await readRequestBody(req);
			const originalContentType = req.headers["content-type"] || "application/json";
			tryonDebug = await buildTryonDebugSnapshot(rawBody, originalContentType);
			const { body, contentType } = await enrichTryonRequestBody(rawBody, originalContentType);
			const forwarded = await parseTryonDebugInput(body, contentType);
			if (tryonDebug) {
				tryonDebug.forwarded = forwarded;
			}
			const response = await supabaseFunctionRequest("tryon", {
				method: "POST",
				headers: {
					"Content-Type": contentType,
				},
				body,
			});
			const payload = await response.text();
			if (!response.ok) {
				const parsedPayload = parseSupabaseError(payload) || {};
				sendJson(
					res,
					response.status,
					withOptionalTryonDebug(
						{
							...((parsedPayload && typeof parsedPayload === "object") ? parsedPayload : {}),
							error:
								parsedPayload?.error ||
								parsedPayload?.message ||
								String(payload || "Nao foi possivel processar o try-on."),
						},
						{
							...(tryonDebug || {}),
							responseStatus: response.status,
							responseBody: String(payload || "").slice(0, 500),
						},
					),
				);
				return true;
			}
			const parsedPayload = parseSupabaseError(payload) || {};
			if (parsedPayload?.fal_request_id) {
				const tryonStore = resolveTryonStoreContext({
					storeId: forwarded.storeId || tryonDebug?.incoming?.storeId || "",
					shopDomain: forwarded.shopDomain || tryonDebug?.incoming?.shopDomain || "",
				});
				rememberTryonJob(parsedPayload.fal_request_id, {
					storeId: tryonStore.storeId,
					storeUrl: tryonStore.shopDomain,
					shopDomain: tryonStore.shopDomain,
				});
				await persistTryonJobRemote(parsedPayload.fal_request_id, tryonStore).catch(() => null);
			}
			sendJson(res, response.status, parsedPayload);
		} catch (error) {
			sendJson(
				res,
				500,
				withOptionalTryonDebug(
					{
						error: error.message || "Nao foi possivel processar o try-on.",
					},
					tryonDebug,
				),
			);
		}
		return true;
	}

	if (pathname.startsWith("/api/widget/tryon-status/") && method === "GET") {
		const predictionId = pathname.split("/").pop();
		if (!predictionId) {
			sendJson(res, 400, { error: "prediction_id is required" });
			return true;
		}
		try {
			let statusPublicId = String(
				reqUrl.searchParams.get("public_id") || reqUrl.searchParams.get("publicId") || "",
			).trim();
			if (!isUsableWidgetPublicId(statusPublicId)) {
				const rawShopDomain = String(
					reqUrl.searchParams.get("shop_domain") || reqUrl.searchParams.get("store_domain") || "",
				).trim();
				const storeId = extractNuvemshopStoreId(reqUrl.searchParams.get("store_id"), rawShopDomain);
				statusPublicId =
					(await resolveWidgetPublicId(storeId, normalizeStoreUrl(rawShopDomain))) || "";
			}
			const response = await supabaseFunctionRequest(
				buildTryonStatusUpstreamPath(predictionId, statusPublicId),
				{ method: "GET" },
			);
			const payload = await response.text();
			const parsedPayload = parseSupabaseError(payload) || {};
			if (
				response.ok &&
				parsedPayload?.status === "completed" &&
				parsedPayload?.output
			) {
				const tryonStore = await resolveTryonJobContext(predictionId, {
					storeId: reqUrl.searchParams.get("store_id") || "",
					shopDomain:
						reqUrl.searchParams.get("shop_domain") ||
						reqUrl.searchParams.get("shopDomain") ||
						"",
				});
				if (tryonStore.storeId) {
					await repairSessionAnalyticsShopDomain(predictionId, tryonStore).catch(() => null);
					const claimed = await claimTryonBillingRemote(predictionId, tryonStore);
					if (claimed) {
						await recordCompletedTryonUsage(
							tryonStore.storeId,
							tryonStore.shopDomain,
							predictionId,
						).catch((error) => {
							console.error(
								"[tryon-billing] record usage failed:",
								error?.message || error,
							);
						});
					}
				} else {
					console.warn(
						"[tryon-billing] missing store for prediction",
						predictionId,
					);
				}
				forgetTryonJob(predictionId);
			}
			sendJson(res, response.status, parsedPayload);
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "Nao foi possivel verificar o try-on.",
			});
		}
		return true;
	}

	if (pathname === "/api/widget/validate-size" && method === "POST") {
		try {
			const rawBody = await readRequestBody(req);
			const enriched = await enrichTryonRequestBody(
				rawBody,
				req.headers["content-type"] || "application/json",
			);
			const response = await supabaseFunctionRequest("validate-size", {
				method: "POST",
				headers: {
					"Content-Type": enriched.contentType || "application/json",
				},
				body: enriched.body,
			});
			const payload = await response.text();
			res.writeHead(response.status, {
				"Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8",
			});
			res.end(payload);
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "Nao foi possivel validar o tamanho.",
			});
		}
		return true;
	}

	if (pathname === "/api/widget/validate-footwear-chat" && method === "POST") {
		try {
			const rawBody = await readRequestBody(req);
			const enriched = await enrichTryonRequestBody(
				rawBody,
				req.headers["content-type"] || "application/json",
			);
			const response = await supabaseFunctionRequest("validate-footwear-chat", {
				method: "POST",
				headers: {
					"Content-Type": enriched.contentType || "application/json",
				},
				body: enriched.body,
			});
			const payload = await response.text();
			res.writeHead(response.status, {
				"Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8",
			});
			res.end(payload);
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "Nao foi possivel processar o assistente de calcados.",
			});
		}
		return true;
	}

	if (pathname === "/api/billing/debug") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		try {
			const snapshot = await buildBillingDebugSnapshot(
				storeContext.storeId,
				storeContext.storeUrl,
			);
			sendJson(res, 200, snapshot);
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "Nao foi possivel gerar o diagnostico de billing.",
			});
		}
		return true;
	}

	if (pathname === "/api/billing") {
		if (!storeContext.storeId) {
			sendJson(res, 200, {
				plan: "ondemand",
				billingStatus: "inactive",
				usage: toUsageSummary({ plan: "ondemand" }),
				plans: getPlanCatalog("ondemand"),
			});
			return true;
		}
		const summary = await getBillingSummary(storeContext.storeId, storeContext.storeUrl);
		if (summary?.stripe?.subscriptionId) {
			const shopRecord = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			).catch(() => null);
			summary.stripe.billingInterval = await resolveStoreBillingInterval(shopRecord);
		}
		sendJson(res, 200, summary);
		return true;
	}

	if (pathname === "/api/billing/plan" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		const payload = await readJsonBody(req);
		const requestedInterval = payload.billingInterval ?? payload.interval ?? "monthly";
		if (!normalizeBillingInterval(requestedInterval)) {
			sendJson(res, 400, {
				error: `Intervalo de cobranca invalido: ${String(requestedInterval)}. Use "monthly" ou "annual".`,
				code: "invalid_billing_interval",
			});
			return true;
		}
		try {
			const record = await saveBillingPlan(
				storeContext.storeId,
				payload.planId,
				storeContext.storeUrl,
				normalizeBillingInterval(requestedInterval),
			);
			if (record?.checkoutRequired && record?.checkoutUrl) {
				sendJson(res, 200, {
					ok: true,
					checkoutRequired: true,
					checkoutUrl: record.checkoutUrl,
					sessionId: record.sessionId,
					plan: record.plan,
					billingInterval: record.billingInterval || "monthly",
				});
				return true;
			}
			const reloadedByStoreUrl = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			).catch(() => null);
			const reloadedByShopKey = await loadLegacyShopRecord(storeContext.storeId, "").catch(
				() => null,
			);
			sendJson(res, 200, {
				ok: true,
				record: omitCredentialFields(record),
				debug: {
					requestedPlanId: String(payload.planId || ""),
					requestStoreUrl: storeContext.storeUrl,
					savedRecordPlan: String(record?.plan || ""),
					savedRecordShopDomain: String(record?.shop_domain || ""),
					reloadedByStoreUrlPlan: String(reloadedByStoreUrl?.plan || ""),
					reloadedByStoreUrlShopDomain: String(reloadedByStoreUrl?.shop_domain || ""),
					reloadedByShopKeyPlan: String(reloadedByShopKey?.plan || ""),
					reloadedByShopKeyShopDomain: String(reloadedByShopKey?.shop_domain || ""),
				},
			});
		} catch (error) {
			if (error?.statusCode === 400) {
				sendJson(res, 400, {
					error: error.message,
					code: error.code || "billing_request_invalid",
					planId: error.planId || null,
					billingInterval: error.interval || null,
				});
				return true;
			}
			sendJson(res, 500, {
				error: error.message || "Nao foi possivel atualizar o plano.",
				debug:
					error?.debug ||
					(await buildBillingDebugSnapshot(
						storeContext.storeId,
						storeContext.storeUrl,
					).catch(() => null)),
			});
		}
		return true;
	}

	if (pathname === "/api/billing/checkout" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		if (!isStripeConfigured()) {
			sendJson(res, 503, { error: "Stripe nao configurado." });
			return true;
		}
		const payload = await readJsonBody(req);
		const planId = normalizePlanId(payload.planId || "growth");
		const requestedInterval = payload.billingInterval ?? payload.interval ?? "monthly";
		if (!normalizeBillingInterval(requestedInterval)) {
			sendJson(res, 400, {
				error: `Intervalo de cobranca invalido: ${String(requestedInterval)}. Use "monthly" ou "annual".`,
				code: "invalid_billing_interval",
			});
			return true;
		}
		try {
			const storeRecord = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			);
			const session = await resolveSession(storeContext.storeId, storeContext.storeUrl);
			const storeInfo = session?.store || storeRecord || { id: storeContext.storeId };
			const baseUrl = getPublicBaseUrl(req).replace(/\/+$/, "");
			const query = new URLSearchParams({
				section: "billing",
				store_id: String(storeContext.storeId),
			});
			if (storeContext.storeUrl) query.set("store_url", storeContext.storeUrl);
			const { session: checkoutSession } = await createStripeCheckoutSession({
				storeId: storeContext.storeId,
				planId,
				billingInterval: normalizeBillingInterval(requestedInterval),
				storeUrl: storeContext.storeUrl,
				shopRecord: storeRecord,
				email: String(storeInfo?.email || storeRecord?.email || ""),
				storeName: String(storeInfo?.name || storeRecord?.name || ""),
				successUrl: `${baseUrl}/app.html?${query.toString()}&billing=success`,
				cancelUrl: `${baseUrl}/app.html?${query.toString()}&billing=cancel`,
				supabaseRequest,
			});
			sendJson(res, 200, {
				ok: true,
				checkoutUrl: checkoutSession.url,
				sessionId: checkoutSession.id,
			});
		} catch (error) {
			sendJson(res, error?.statusCode === 400 ? 400 : 500, {
				error: error.message || "Nao foi possivel iniciar checkout.",
				...(error?.code ? { code: error.code } : {}),
			});
		}
		return true;
	}

	if (pathname === "/api/billing/portal" && method === "POST") {
		if (!storeContext.storeId) {
			sendJson(res, 400, { error: "store_id is required" });
			return true;
		}
		if (!isStripeConfigured()) {
			sendJson(res, 503, { error: "Stripe nao configurado." });
			return true;
		}
		try {
			const shopRecord = await loadLegacyShopRecord(
				storeContext.storeId,
				storeContext.storeUrl,
			);
			if (!shopRecord?.stripe_customer_id) {
				sendJson(res, 400, { error: "Nenhum cliente Stripe vinculado a esta loja." });
				return true;
			}
			const baseUrl = getPublicBaseUrl(req).replace(/\/+$/, "");
			const query = new URLSearchParams({
				section: "billing",
				store_id: String(storeContext.storeId),
			});
			if (storeContext.storeUrl) query.set("store_url", storeContext.storeUrl);
			const portalSession = await createStripePortalSession({
				storeId: storeContext.storeId,
				shopRecord,
				returnUrl: `${baseUrl}/app.html?${query.toString()}`,
			});
			sendJson(res, 200, { ok: true, portalUrl: portalSession.url });
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel abrir o portal." });
		}
		return true;
	}

	if (pathname === "/api/analytics/summary") {
		if (!storeContext.storeId) {
			const emptySummary = buildAnalyticsSummary({ sessions: [], periodDays: Number(reqUrl.searchParams.get("days") || 30) || 30 });
			sendJson(res, 200, {
				...emptySummary,
				totalSessions: 0,
				usage: toUsageSummary({ plan: "ondemand" }),
				avgByGender: {
					male: { height: null, weight: null },
					female: { height: null, weight: null },
				},
				usageByCollection: [],
				sizeDistribution: [],
				bodyTypeDistribution: [],
				topRecommendations: [],
				orderMetrics: {
					ordersAfter: 0,
					omafitOrdersAfter: 0,
					omafitRevenueAfter: 0,
					returnsAfter: 0,
				},
			});
			return true;
		}
		try {
			const summary = await getAnalyticsSummary(
				storeContext.storeId,
				storeContext.storeUrl,
				reqUrl.searchParams.get("days") || 30,
			);
			sendJson(res, 200, summary);
		} catch (error) {
			sendJson(res, 500, { error: error.message || "Nao foi possivel carregar analytics." });
		}
		return true;
	}

	if (pathname === "/api/webhooks/stripe" && method === "POST") {
		const rawBody = await readRequestBody(req);
		const signature =
			req.headers["stripe-signature"] || req.headers["http_stripe_signature"];
		const event = verifyStripeWebhookSignature(rawBody, signature);
		if (!event) {
			sendJson(res, 400, { error: "Invalid Stripe webhook signature" });
			return true;
		}
		try {
			const result = await handleStripeWebhookEvent(event, {
				supabaseRequest,
				upsertStoreRecord,
				resolveSession,
				getPlanDefinition,
				convertUsdToBrl,
				resolveUsdToBrlRate,
				loadLegacyShopRecord,
			});
			sendJson(res, 200, { received: true, ...result });
		} catch (error) {
			sendJson(res, 500, {
				error: error.message || "Stripe webhook handler failed",
			});
		}
		return true;
	}

	if (pathname === "/api/webhooks/nuvemshop" && method === "POST") {
		const rawBody = await readRequestBody(req);
		const signature =
			req.headers["x-linkedstore-hmac-sha256"] ||
			req.headers["http_x_linkedstore_hmac_sha256"];
		let parsedForAudit = {};
		try {
			parsedForAudit = JSON.parse(rawBody.toString("utf8") || "{}");
		} catch (_error) {
			parsedForAudit = {};
		}
		const signatureValid = verifyWebhookSignature(rawBody, signature);
		appendWebhookAudit({
			event: String(parsedForAudit?.event || classifyNuvemshopCompliance(parsedForAudit) || ""),
			storeId: String(parsedForAudit?.store_id || ""),
			signatureValid,
			hasConceptCode: Boolean(parsedForAudit?.concept_code),
			hasServiceId: Boolean(parsedForAudit?.service_id),
		});
		if (!signatureValid) {
			sendJson(res, 401, { error: "Invalid webhook signature" });
			return true;
		}
		const payload = JSON.parse(rawBody.toString("utf8") || "{}");
		const storeId = String(payload.store_id || "").trim();
		if (payload.event === "app/uninstalled" && storeId) {
			const currentSession = getSession(storeId);
			const shopKey = getCanonicalShopKey(storeId);
			const storeUrl = normalizeStoreUrl(currentSession?.store?.url || "");
			await handleNuvemshopAppUninstalled({
				storeId,
				shopKey,
				storeUrl,
				supabaseRequest,
				deleteSession,
				deleteNuvemshopCredential,
			});
		}
		if (payload.event === "subscription/updated" && storeId) {
			const currentSession = getSession(storeId);
			const persistedSession = persistSession({
				...(currentSession || { storeId }),
				billingConceptCode: String(payload.concept_code || "").trim(),
				billingServiceId: String(payload.service_id || getNuvemshopAppId() || "").trim(),
			});
			await saveNuvemshopCredential(persistedSession || currentSession || { storeId }).catch(
				() => null,
			);
			try {
				const conceptCode = String(payload.concept_code || "").trim();
				const serviceId = String(payload.service_id || getNuvemshopAppId() || "").trim();
				if (conceptCode && serviceId) {
					const subscription = await getNuvemshopSubscription(conceptCode, serviceId);
					const syncedSession = persistSession({
						...(getSession(storeId) || { storeId }),
						billingConceptCode: conceptCode,
						billingServiceId: serviceId,
						billingNextExecution: subscription?.next_execution || null,
					});
					await saveNuvemshopCredential(syncedSession || { storeId }).catch(() => null);
					await syncBillingStateFromSubscription(
						storeId,
						currentSession?.store?.url || "",
						subscription,
						subscription?.plan?.external_reference || "",
					);
				}
			} catch (_error) {
				// best effort sync
			}
		}
		if (payload.event === "app/resumed" && storeId) {
			const activeSession = getSession(storeId);
			if (activeSession) {
				await upsertStoreRecord(activeSession, {
					...activeSession.store,
					id: storeId,
					billing_status: "active",
				});
			}
		}
		if (payload.event === "app/suspended" && storeId) {
			const activeSession = getSession(storeId);
			if (activeSession) {
				await upsertStoreRecord(activeSession, {
					...activeSession.store,
					id: storeId,
					billing_status: "suspended",
				});
			}
		}
		if (payload.event === "order/paid" && storeId) {
			try {
				const orderSession = await resolveSession(storeId);
				if (orderSession?.accessToken) {
					const orderId = String(payload.id || payload.order_id || "").trim();
					if (orderId) {
						const orderResponse = await nuvemshopApi(orderSession, `/orders/${orderId}`, {
							method: "GET",
						});
						if (orderResponse.ok) {
							const order = await orderResponse.json().catch(() => null);
							if (order) {
								const shopKey = getCanonicalShopKey(storeId);
								const storeUrl = normalizeStoreUrl(orderSession.store?.url || "");
								await markNuvemshopAbandonedTryonsRecovered({
									shopKey,
									orderId,
									order,
									supabaseRequest,
								});
								await upsertOmafitOrderAnalytics({
									shopDomain: shopKey,
									order,
									supabaseRequest,
									supabaseDelete,
								});
								if (storeUrl && storeUrl !== shopKey) {
									await upsertOmafitOrderAnalytics({
										shopDomain: storeUrl,
										order,
										supabaseRequest,
										supabaseDelete,
									});
								}
							}
						}
					}
				}
			} catch (_error) {
				// best effort order analytics
			}
		}
		const complianceKind = classifyNuvemshopCompliance(payload);
		if (complianceKind && storeId) {
			const shopKey = getCanonicalShopKey(storeId);
			const currentSession = getSession(storeId);
			let storeUrl = normalizeStoreUrl(currentSession?.store?.url || "");
			if (!storeUrl) {
				const credential = await loadNuvemshopCredential(storeId);
				storeUrl = normalizeStoreUrl(credential?.store_url || "");
			}
			if (complianceKind === "store_redact") {
				await handleStoreRedact({
					storeId,
					shopKey,
					storeUrl,
					supabaseRequest,
					supabaseDelete,
					deleteSession,
					deleteNuvemshopCredential,
				});
				clearPrivacyExports(PRIVACY_EXPORTS_FILE, storeId);
			}
			if (complianceKind === "customer_redact") {
				await handleCustomerRedact({
					shopKey,
					storeUrl,
					customerId: payload.customer?.id || payload.customer_id,
					orderIds: payload.orders_to_redact,
					supabaseDelete,
				});
			}
			if (complianceKind === "customer_data_request") {
				const result = await handleCustomerDataRequest({
					shopKey,
					storeUrl,
					customerId: payload.customer?.id || payload.customer_id,
					supabaseSelectAll,
				});
				await persistCustomerDataRequest(storeId, payload, result);
			}
		}
		sendJson(res, 200, { ok: true });
		return true;
	}

	return false;
}

async function handleAuth(req, res, reqUrl) {
	if (reqUrl.pathname === "/auth/install") {
		const authUrl = createOAuthAuthorizeUrl();
		if (!authUrl) {
			sendJson(res, 500, {
				error: "Configure NUVEMSHOP_APP_ID before starting the install flow.",
			});
			return true;
		}
		res.writeHead(302, { Location: authUrl });
		res.end();
		return true;
	}

	if (reqUrl.pathname === "/auth/callback") {
		const code = reqUrl.searchParams.get("code") || "";
		const state = reqUrl.searchParams.get("state") || "";
		if (!code) {
			sendJson(res, 400, { error: "Missing authorization code" });
			return true;
		}
		if (state) {
			const stateValidation = validateOAuthState(state);
			if (!stateValidation.ok) {
				sendJson(res, 400, { error: "Invalid OAuth state" });
				return true;
			}
		}
		try {
			const tokenData = await exchangeCodeForToken(code);
			const storeId = String(tokenData.user_id || tokenData.store_id || "").trim();
			if (!tokenData?.access_token || !storeId) {
				throw new Error("OAuth token response missing access token or store id");
			}
			const baseSession = persistSession({
				storeId,
				accessToken: tokenData.access_token,
				scope: tokenData.scope || "",
				tokenType: tokenData.token_type || "bearer",
			});
			await saveNuvemshopCredential(baseSession, { id: storeId });
			const storeData = await fetchStoreInfo(baseSession);
			const session = persistSession({
				...baseSession,
				store: {
					id: String(storeData.id),
					name: toLocalizedValue(storeData.name, storeData.admin_language || "pt"),
					url: normalizeStoreUrl(storeData.original_domain || storeData.domains?.[0] || ""),
					language: storeData.admin_language || storeData.main_language || "pt",
					currency: storeData.main_currency || "BRL",
					country: storeData.country || "",
				},
				lastSyncAt: new Date().toISOString(),
			});
			await saveNuvemshopCredential(session, storeData);
			await upsertStoreRecord(session, storeData);
			await ensureWebhooks(session, req);
			await reactivateWidgetKeysForStore(
				session.storeId,
				normalizeStoreUrl(storeData.original_domain || storeData.domains?.[0] || ""),
			).catch(() => null);
			const storeDomain = normalizeStoreUrl(
				storeData.original_domain || storeData.domains?.[0] || session.store?.url || "",
			);
			const appId = getNuvemshopAppId();
			const appUrl =
				isSafeStoreHostname(storeDomain) && appId
					? `https://${storeDomain}/admin/apps/${encodeURIComponent(appId)}`
					: `${getPublicBaseUrl(req)}/app.html?connected=1`;
			res.writeHead(302, { Location: appUrl });
			res.end();
		} catch (error) {
			console.error("[auth.callback]", error?.message || "oauth_callback_failed");
			sendJson(res, 500, {
				error: "Nao foi possivel concluir a autenticacao.",
			});
		}
		return true;
	}
	return false;
}

function serveStaticFile(reqUrl, res) {
	let urlPath = reqUrl.pathname;
	if (urlPath === "/") urlPath = "/index.html";
	if (urlPath === "/app") urlPath = "/app.html";
	if (urlPath === "/manifest.json") {
		sendText(res, 404, "Not found");
		return;
	}
	
	let filePath = join(DIST_DIR, urlPath);
	if (!filePath.startsWith(DIST_DIR)) {
		sendText(res, 403, "Forbidden");
		return;
	}

	try {
		const stats = statSync(filePath);
		if (stats.isDirectory()) {
			filePath = join(filePath, "index.html");
		}
		const ext = extname(filePath);
		res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
		if (ext === ".html") {
			res.setHeader("Cache-Control", "no-store");
		}
		if (ext === ".js" || ext === ".css") {
			res.setHeader("Cache-Control", "no-cache, must-revalidate");
		}
		res.writeHead(200);
		createReadStream(filePath).pipe(res);
	} catch (error) {
		if (error.code === "ENOENT") {
			sendText(res, 404, "File not found");
					return;
		}
		sendText(res, 500, "Server error");
	}
}

const server = createServer(async (req, res) => {
	const reqUrl = new URL(req.url || "/", `http://${req.headers.host || `localhost:${PORT}`}`);
	setCommonHeaders(res);
	console.log(`[${new Date().toISOString()}] ${req.method} ${reqUrl.pathname}`);

	if (req.method === "OPTIONS") {
		res.writeHead(200);
		res.end();
		return;
	}

	try {
		if (reqUrl.pathname === "/reengagement/unsubscribe" && (req.method === "GET" || req.method === "POST")) {
			const token = reqUrl.searchParams.get("token") || "";
			const payload = verifyUnsubscribeToken(token);
			const source = req.method === "POST" ? "one_click_post" : "one_click_get";
			let out;
			if (!payload) {
				out = {
					ok: false,
					title: "Link inválido",
					message: "Não foi possível validar este link de descadastro.",
					globalUrl: "",
				};
			} else {
				const scopeOverride = reqUrl.searchParams.get("scope");
				const scope = scopeOverride === "global" ? "global" : payload.scope || "shop";
				const result = await recordReengagementUnsubscribe({
					shopperId: payload.shopperId || null,
					emailHash: payload.emailHash || null,
					phoneHash: payload.phoneHash || null,
					channel: scope === "global" ? "all" : payload.channel || "all",
					scope,
					shopDomain: scope === "global" ? null : payload.shopDomain || null,
					source,
				});
				if (!result.ok) {
					out = {
						ok: false,
						title: "Erro ao descadastrar",
						message: "Não conseguimos registrar o seu descadastro agora. Tente novamente em instantes.",
						globalUrl: "",
					};
				} else {
					const globalUrl =
						scope === "shop"
							? `${reqUrl.pathname}?token=${encodeURIComponent(token)}&scope=global`
							: "";
					out = {
						ok: true,
						title: "Descadastro confirmado",
						message:
							scope === "global"
								? "Você não receberá mais mensagens de reengajamento de nenhuma loja via Omafit."
								: `Você não receberá mais mensagens de reengajamento de ${payload.shopDomain || "esta loja"}.`,
						globalUrl,
					};
				}
			}

			if (req.method === "POST") {
				res.writeHead(out.ok ? 200 : 400, {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "no-store",
				});
				res.end(JSON.stringify({ ok: out.ok }));
				return;
			}

			const esc = (s) =>
				String(s || "")
					.replace(/&/g, "&amp;")
					.replace(/</g, "&lt;")
					.replace(/>/g, "&gt;")
					.replace(/"/g, "&quot;");
			const globalCta = out.globalUrl
				? `<p style="margin-top:16px"><a href="${esc(out.globalUrl)}" style="color:#111827;text-decoration:underline">Cancelar recebimento de todas as lojas Omafit</a></p>`
				: "";
			res.writeHead(out.ok ? 200 : 400, {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-store",
			});
			res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${esc(out.title)}</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:#f9fafb;color:#111827;padding:40px 16px;margin:0"><main style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px"><h1 style="font-size:20px;margin:0 0 12px">${esc(out.title)}</h1><p style="font-size:15px;line-height:1.5;margin:0;color:#374151">${esc(out.message)}</p>${globalCta}</main></body></html>`);
			return;
		}
		if (await handleAuth(req, res, reqUrl)) return;
		if (await handleApi(req, res, reqUrl)) return;
		serveStaticFile(reqUrl, res);
	} catch (error) {
		console.error("[Omafit] Unhandled server error:", error);
		sendJson(res, 500, {
			error: error?.message || "Internal server error",
		});
	}
});

server.listen(PORT, () => {
	console.log(`Server running at http://localhost:${PORT}/`);
});

