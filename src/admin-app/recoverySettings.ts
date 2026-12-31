export const RECOVERY_WINDOWS = [5, 15, 30, 60, 120, 360, 1440] as const;

export type RecoverySettings = {
	enabled: boolean;
	whatsappAutoEnabled: boolean;
	captureEmailEnabled: boolean;
	captureWhatsappEnabled: boolean;
	abandonmentWindowMinutes: number;
	couponCode: string;
	emailSubject: string;
	emailMessage: string;
	whatsappMessage: string;
	maxPer7d: number;
	maxPer30d: number;
};

export const DEFAULT_RECOVERY_SETTINGS: RecoverySettings = {
	enabled: false,
	whatsappAutoEnabled: false,
	captureEmailEnabled: true,
	captureWhatsappEnabled: true,
	abandonmentWindowMinutes: 60,
	couponCode: "",
	emailSubject:
		"Você provou {{produto}} — seu tamanho {{tamanho}} está esperando",
	emailMessage:
		"Oi! Vimos que você provou {{produto}} (tamanho recomendado: {{tamanho}}). {{cupom}}Volte para finalizar sua compra quando quiser.",
	whatsappMessage:
		"Oi! Vi que você provou {{produto}} (tamanho {{tamanho}}) na nossa loja. {{cupom}}Posso te ajudar a finalizar o pedido?",
	maxPer7d: 1,
	maxPer30d: 3,
};

export function readRecoverySettings(
	raw?: Partial<RecoverySettings> | null,
): RecoverySettings {
	const s = raw || {};
	const d = DEFAULT_RECOVERY_SETTINGS;
	return {
		enabled: Boolean(s.enabled),
		whatsappAutoEnabled: Boolean(s.whatsappAutoEnabled),
		captureEmailEnabled: s.captureEmailEnabled !== false,
		captureWhatsappEnabled: s.captureWhatsappEnabled !== false,
		abandonmentWindowMinutes: RECOVERY_WINDOWS.some(
			(w) => w === Number(s.abandonmentWindowMinutes),
		)
			? Number(s.abandonmentWindowMinutes)
			: 60,
		couponCode: s.couponCode || "",
		emailSubject: s.emailSubject || d.emailSubject,
		emailMessage: s.emailMessage || d.emailMessage,
		whatsappMessage: s.whatsappMessage || d.whatsappMessage,
		maxPer7d: Number(s.maxPer7d) || 1,
		maxPer30d: Number(s.maxPer30d) || 3,
	};
}

export function renderRecoveryMessage(
	template: string,
	item: {
		productTitle?: string;
		recommendedSize?: string;
		productUrl?: string;
	},
	coupon: string,
	shop: string,
): string {
	const product = String(item.productTitle || "").trim() || "a peça";
	const size =
		item.recommendedSize && item.recommendedSize !== "—"
			? item.recommendedSize.trim()
			: "";
	const couponText = coupon.trim() ? `Use o cupom ${coupon.trim()}. ` : "";
	return String(template || "")
		.replace(/\{\{\s*(produto|product)\s*\}\}/gi, () => product)
		.replace(/\{\{\s*(tamanho|size)\s*\}\}/gi, () => size || "ideal")
		.replace(/\{\{\s*(cupom|coupon)\s*\}\}/gi, () => couponText)
		.replace(/\{\{\s*(loja|shop)\s*\}\}/gi, () => shop)
		.replace(/\{\{\s*(link)\s*\}\}/gi, () => item.productUrl || "")
		.replace(/\s{2,}/g, " ")
		.trim();
}

export function recoveryErrorCode(payload: unknown): string {
	if (payload && typeof payload === "object" && "error" in payload) {
		return String((payload as { error?: unknown }).error || "");
	}
	return "";
}
