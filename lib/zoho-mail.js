/**
 * Zoho ZeptoMail HTTPS delivery helper (parity with `omafit/app/zoho-mail.server.js`).
 * Uses native fetch so it works reliably on Railway where outbound SMTP is blocked.
 */
function getConfig() {
	const zeptoToken = String(
		process.env.ZOHO_ZEPTOMAIL_TOKEN || process.env.ZEPTOMAIL_API_KEY || "",
	).trim();
	const from = String(process.env.ZOHO_MAIL_FROM || process.env.ZOHO_SMTP_USER || "").trim();
	const fromName = String(process.env.ZOHO_MAIL_FROM_NAME || "Omafit").trim();
	return { zeptoToken, from, fromName };
}

export function isZohoMailConfigured() {
	const { zeptoToken, from } = getConfig();
	return Boolean(zeptoToken && from);
}

export function getZohoMailDeliveryMode() {
	return isZohoMailConfigured() ? "zeptomail" : "unconfigured";
}

/**
 * @param {{ to: string, subject: string, text: string, html?: string, replyTo?: string, headers?: Record<string, string>, fetchImpl?: typeof fetch }} params
 */
export async function sendZohoMail({
	to,
	subject,
	text,
	html,
	replyTo,
	headers,
	fetchImpl = fetch,
}) {
	const { zeptoToken, from, fromName } = getConfig();
	if (!zeptoToken) {
		throw new Error("zoho_zeptomail_not_configured");
	}
	if (!from) {
		throw new Error("zoho_from_missing");
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 20_000);

	try {
		const response = await fetchImpl("https://api.zeptomail.com/v1.1/email", {
			method: "POST",
			signal: controller.signal,
			headers: {
				Authorization: `Zoho-enczapikey ${zeptoToken}`,
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify({
				from: { address: from, name: fromName },
				to: [{ email_address: { address: to } }],
				subject,
				htmlbody: html || undefined,
				textbody: text || undefined,
				reply_to: replyTo ? [{ address: replyTo, name: fromName }] : undefined,
				mime_headers: headers && Object.keys(headers).length ? headers : undefined,
			}),
		});

		const payload = await response.json().catch(() => ({}));
		if (!response.ok) {
			const detail =
				payload?.error?.message ||
				payload?.message ||
				payload?.data?.[0]?.message ||
				`HTTP ${response.status}`;
			throw new Error(`zeptomail_send_failed: ${detail}`);
		}

		const requestId =
			payload?.request_id ||
			payload?.data?.[0]?.message_id ||
			payload?.data?.[0]?.code ||
			"queued";

		return { messageId: String(requestId), transport: "zeptomail" };
	} catch (err) {
		if (err?.name === "AbortError") {
			throw new Error("zeptomail_timeout");
		}
		throw err;
	} finally {
		clearTimeout(timer);
	}
}
