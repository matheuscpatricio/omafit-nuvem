export const DEFAULT_RECOVERY_TEMPLATE_NAME = "omafit_tryon_recovery_v1";
export const META_GRAPH_SDK_VERSION = "v21.0";
export const FACEBOOK_SDK_URL = "https://connect.facebook.net/en_US/sdk.js";

export type TemplateStatus = "approved" | "pending" | "rejected" | "not_created";
export type DeliveryStatusKey = "sent" | "delivered" | "read" | "failed";

export type WhatsappConnectionStatus = {
	connected: boolean;
	missingWabaId: boolean;
	displayPhone: string | null;
	wabaId: string | null;
	templateStatus: TemplateStatus;
	embeddedSignupReady: boolean;
	metaAppId: string | null;
	metaConfigId: string | null;
};

export type DeliveryBadgeMeta = {
	key: DeliveryStatusKey;
	background: string;
	color: string;
};

declare global {
	interface Window {
		FB?: {
			init: (opts: Record<string, unknown>) => void;
			login: (cb: (res: { authResponse?: { code?: string } }) => void, opts: Record<string, unknown>) => void;
		};
		fbAsyncInit?: () => void;
	}
}

export function normalizeWhatsappConnectionStatus(
	raw: Record<string, unknown> | null | undefined,
): WhatsappConnectionStatus {
	const src = raw && typeof raw === "object" ? raw : {};
	const metaAppId = String(src.metaAppId ?? src.meta_app_id ?? "").trim() || null;
	const metaConfigId = String(src.metaConfigId ?? src.meta_config_id ?? "").trim() || null;
	const rawTpl = String(src.templateStatus ?? src.template_status ?? "")
		.trim()
		.toLowerCase();

	let templateStatus: TemplateStatus = "not_created";
	if (rawTpl === "approved") templateStatus = "approved";
	else if (rawTpl === "pending" || rawTpl === "in_review") templateStatus = "pending";
	else if (rawTpl === "rejected" || rawTpl === "paused" || rawTpl === "disabled") templateStatus = "rejected";

	const embeddedSignupReady = Boolean(
		src.embeddedSignupReady ?? src.embedded_signup_ready ?? (metaAppId && metaConfigId),
	);

	const wabaId = String(src.wabaId ?? src.waba_id ?? "").trim() || null;
	const connected = Boolean(src.connected);
	const missingWabaId = Boolean(src.missingWabaId ?? src.missing_waba_id ?? (connected && !wabaId));

	return {
		connected,
		missingWabaId,
		displayPhone: String(src.displayPhone ?? src.display_phone ?? "").trim() || null,
		wabaId,
		templateStatus,
		embeddedSignupReady,
		metaAppId,
		metaConfigId,
	};
}

export function getWhatsappRecoveryMode(status: WhatsappConnectionStatus | null | undefined): "meta" | "manual" {
	if (status?.connected && status?.templateStatus === "approved") {
		return "meta";
	}
	return "manual";
}

export function normalizeDeliveryStatus(status: string | null | undefined): DeliveryBadgeMeta | null {
	const s = String(status || "").trim().toLowerCase();
	if (s === "sent" || s === "queued" || s === "accepted") {
		return { key: "sent", background: "#e0f2fe", color: "#0369a1" };
	}
	if (s === "delivered") {
		return { key: "delivered", background: "#dcfce7", color: "#15803d" };
	}
	if (s === "read") {
		return { key: "read", background: "#d1fae5", color: "#047857" };
	}
	if (s === "failed" || s === "undelivered" || s === "error") {
		return { key: "failed", background: "#fee2e2", color: "#b91c1c" };
	}
	return null;
}

export function extractEmbeddedSignupSessionInfo(
	origin: string,
	data: unknown,
): { waba_id: string | null; phone_number_id: string | null } | null {
	if (!origin || !/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(origin)) {
		return null;
	}
	let parsed: unknown = data;
	if (typeof data === "string") {
		try {
			parsed = JSON.parse(data);
		} catch {
			return null;
		}
	}
	if (!parsed || typeof parsed !== "object") return null;
	const rec = parsed as Record<string, unknown>;
	if (rec.type !== "WA_EMBEDDED_SIGNUP") return null;
	if (rec.event !== "FINISH" && rec.event !== "FINISH_ONLY_WABA") return null;
	const info = rec.data && typeof rec.data === "object" ? (rec.data as Record<string, unknown>) : {};
	return {
		waba_id: String(info.waba_id || "").trim() || null,
		phone_number_id: String(info.phone_number_id || "").trim() || null,
	};
}

export function launchMetaEmbeddedSignup(params: {
	metaAppId: string;
	metaConfigId: string;
}): Promise<{ code: string; waba_id: string | null; phone_number_id: string | null }> {
	const { metaAppId, metaConfigId } = params;
	if (typeof window === "undefined" || typeof document === "undefined") {
		return Promise.reject(new Error("browser_only"));
	}
	if (!metaAppId || !metaConfigId) {
		return Promise.reject(new Error("embedded_signup_not_configured"));
	}

	const ensureSdk = () =>
		new Promise<NonNullable<Window["FB"]>>((resolve, reject) => {
			if (window.FB && typeof window.FB.login === "function") {
				window.FB.init({
					appId: metaAppId,
					autoLogAppEvents: true,
					xfbml: false,
					version: META_GRAPH_SDK_VERSION,
				});
				resolve(window.FB);
				return;
			}

			const prevInit = window.fbAsyncInit;
			window.fbAsyncInit = () => {
				if (typeof prevInit === "function") prevInit();
				if (!window.FB) {
					reject(new Error("fb_sdk_load_failed"));
					return;
				}
				window.FB.init({
					appId: metaAppId,
					autoLogAppEvents: true,
					xfbml: false,
					version: META_GRAPH_SDK_VERSION,
				});
				resolve(window.FB);
			};

			const existingScript = document.getElementById("facebook-jssdk");
			if (existingScript) {
				existingScript.addEventListener("error", () => reject(new Error("fb_sdk_load_failed")), { once: true });
				return;
			}

			const script = document.createElement("script");
			script.id = "facebook-jssdk";
			script.async = true;
			script.defer = true;
			script.crossOrigin = "anonymous";
			script.src = FACEBOOK_SDK_URL;
			script.onerror = () => reject(new Error("fb_sdk_load_failed"));
			document.head.appendChild(script);
		});

	return ensureSdk().then(
		(FB) =>
			new Promise((resolve, reject) => {
				let sessionInfo: { waba_id: string | null; phone_number_id: string | null } = {
					waba_id: null,
					phone_number_id: null,
				};

				const onMessage = (event: MessageEvent) => {
					const info = extractEmbeddedSignupSessionInfo(event.origin, event.data);
					if (info) sessionInfo = info;
				};

				window.addEventListener("message", onMessage);

				FB.login(
					(response) => {
						window.removeEventListener("message", onMessage);
						const code = response?.authResponse?.code;
						if (!code) {
							reject(new Error("embedded_signup_cancelled"));
							return;
						}
						resolve({
							code: String(code),
							waba_id: sessionInfo.waba_id,
							phone_number_id: sessionInfo.phone_number_id,
						});
					},
					{
						config_id: metaConfigId,
						response_type: "code",
						override_default_response_type: true,
						extras: {
							setup: {},
							featureType: "",
							sessionInfoVersion: "3",
						},
					},
				);
			}),
	);
}
