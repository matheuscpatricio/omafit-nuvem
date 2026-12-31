export type EmailCaptureContext = {
	shopDomain: string;
	publicId: string;
	appBaseUrl: string;
	productHandle: string;
	productName: string;
	language?: string;
	primaryColor?: string;
	captureEmailEnabled: boolean;
};

type Copy = {
	title: (name: string) => string;
	hint: string;
	consent: string;
	consentRequired: string;
	placeholder: string;
	button: string;
	dismiss: string;
	success: string;
	invalid: string;
	error: string;
};

const COPY: Record<"pt" | "es" | "en", Copy> = {
	pt: {
		title: (name) => (name ? `Gostou de ${name}?` : "Gostou desta peça?"),
		hint: "Deixe seu e-mail e a loja pode te avisar sobre esta peça. A foto do provador não é guardada.",
		consent: "Ao salvar, você aceita receber e-mails da loja sobre esta peça.",
		consentRequired: "Marque que você aceita receber e-mails da loja para salvar.",
		placeholder: "voce@email.com",
		button: "Salvar e-mail",
		dismiss: "Agora não",
		success: "E-mail salvo.",
		invalid: "Digite um e-mail válido.",
		error: "Não foi possível salvar agora.",
	},
	es: {
		title: (name) => (name ? `¿Te gustó ${name}?` : "¿Te gustó esta prenda?"),
		hint: "Deja tu correo y la tienda puede avisarte sobre esta pieza. No guardamos la foto del probador.",
		consent: "Al guardar, aceptas recibir correos de la tienda sobre esta pieza.",
		consentRequired: "Marca que aceptas recibir correos de la tienda para guardar.",
		placeholder: "tu@email.com",
		button: "Guardar correo",
		dismiss: "Ahora no",
		success: "Correo guardado.",
		invalid: "Escribe un correo válido.",
		error: "No se pudo guardar ahora.",
	},
	en: {
		title: (name) => (name ? `Like ${name}?` : "Like this piece?"),
		hint: "Leave your email so the store can follow up on this item. We do not save the try-on photo.",
		consent: "By saving, you agree to hear from the store about this item.",
		consentRequired: "Check that you agree to hear from the store before saving.",
		placeholder: "you@email.com",
		button: "Save email",
		dismiss: "Not now",
		success: "Email saved.",
		invalid: "Enter a valid email.",
		error: "Could not save right now.",
	},
};

export function emailCaptureCopy(language?: string): Copy {
	const lang = String(language || "pt").trim().toLowerCase().slice(0, 2);
	if (lang === "es" || lang === "en") return COPY[lang];
	return COPY.pt;
}

export function captureEmailEnabledFromConfig(config: unknown): boolean {
	if (!config || typeof config !== "object") return true;
	const row = config as { capture_email_enabled?: unknown; captureEmailEnabled?: unknown };
	if (row.capture_email_enabled === false || row.captureEmailEnabled === false) return false;
	return true;
}

function signingSecret(): string {
	return String(
		(typeof import.meta !== "undefined" &&
			(import.meta.env?.VITE_OMAFIT_WIDGET_HMAC_SECRET ||
				import.meta.env?.VITE_WIDGET_CATALOG_HMAC_SECRET)) ||
			"",
	).trim();
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		enc.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
	return Array.from(new Uint8Array(sig))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

function remember(storage: Storage, key: string) {
	try {
		storage.setItem(key, "1");
	} catch {
		// storage may be unavailable
	}
}

function remembered(storage: Storage, key: string): boolean {
	try {
		return storage.getItem(key) === "1";
	} catch {
		return false;
	}
}

export function emailCaptureStorageKeys(shopDomain: string, productHandle: string) {
	const shop = String(shopDomain || "").trim().toLowerCase();
	const productKey = String(productHandle || "").trim() || "product";
	return {
		savedKey: `omafit_email_saved_v1:${shop}:${productKey}`,
		dismissKey: `omafit_email_dismiss_v1:${shop}:${productKey}`,
	};
}

export function offerEmailCaptureAfterClose(context: EmailCaptureContext, delayMs: number) {
	if (typeof window === "undefined" || typeof document === "undefined") return;
	window.setTimeout(() => {
		void showEmailCapture(context);
	}, delayMs);
}

export function closeDelayMs(): number {
	const reduced =
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	return reduced ? 0 : 250;
}

async function showEmailCapture(context: EmailCaptureContext) {
	if (!context.captureEmailEnabled) return;
	if (!context.shopDomain || !context.publicId) return;
	if (document.getElementById("omafit-email-capture")) return;
	const { savedKey, dismissKey } = emailCaptureStorageKeys(context.shopDomain, context.productHandle);
	if (remembered(window.localStorage, savedKey)) return;
	if (remembered(window.sessionStorage, dismissKey)) return;
	if (document.getElementById("omafit-legacy-modal") && !(document.getElementById("omafit-legacy-modal") as HTMLElement).hidden) {
		return;
	}

	const copy = emailCaptureCopy(context.language);
	const name = String(context.productName || "").trim().slice(0, 80);
	const primary = context.primaryColor || "#810707";
	const card = document.createElement("aside");
	card.id = "omafit-email-capture";
	card.setAttribute("role", "dialog");
	card.setAttribute("aria-label", copy.title(name));
	card.style.cssText =
		"position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:min(420px,calc(100% - 24px));" +
		"background:#fff;color:#1a1a1a;border-radius:16px;box-shadow:0 16px 40px rgba(0,0,0,.22);" +
		"z-index:1000003;padding:16px;box-sizing:border-box;font-family:inherit;";

	const title = document.createElement("div");
	title.textContent = copy.title(name);
	title.style.cssText = "font-size:16px;font-weight:650;line-height:1.3;margin:0 28px 6px 0;";

	const hint = document.createElement("p");
	hint.textContent = copy.hint;
	hint.style.cssText = "margin:0 0 10px;font-size:13px;line-height:1.4;color:#3d3d3d;";

	const form = document.createElement("form");
	form.style.cssText = "display:flex;gap:8px;align-items:center;";

	const trap = document.createElement("input");
	trap.type = "text";
	trap.name = "company";
	trap.tabIndex = -1;
	trap.autocomplete = "off";
	trap.setAttribute("aria-hidden", "true");
	trap.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;opacity:0;";

	const input = document.createElement("input");
	input.type = "email";
	input.required = true;
	input.placeholder = copy.placeholder;
	input.autocomplete = "email";
	input.setAttribute("aria-label", copy.placeholder);
	input.style.cssText =
		"flex:1;min-width:0;height:42px;border:1px solid #d0d0d0;border-radius:10px;padding:0 12px;font:inherit;font-size:14px;";

	const submit = document.createElement("button");
	submit.type = "submit";
	submit.textContent = copy.button;
	submit.style.cssText =
		`height:42px;border:0;border-radius:10px;padding:0 14px;background:${primary};color:#fff;font:inherit;font-size:14px;font-weight:650;cursor:pointer;white-space:nowrap;`;

	const consentLabel = document.createElement("label");
	consentLabel.style.cssText =
		"display:flex;gap:8px;align-items:flex-start;margin:8px 0 0;font-size:11px;line-height:1.35;color:#666;cursor:pointer;";
	const consent = document.createElement("input");
	consent.type = "checkbox";
	consent.required = true;
	consent.name = "consent";
	consent.style.cssText = "margin-top:2px;";
	const consentText = document.createElement("span");
	consentText.textContent = copy.consent;
	consentLabel.appendChild(consent);
	consentLabel.appendChild(consentText);

	const feedback = document.createElement("p");
	feedback.style.cssText = "margin:8px 0 0;font-size:13px;line-height:1.3;min-height:0;";

	const dismiss = document.createElement("button");
	dismiss.type = "button";
	dismiss.textContent = "×";
	dismiss.setAttribute("aria-label", copy.dismiss);
	dismiss.style.cssText =
		"position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;background:transparent;font-size:24px;line-height:1;cursor:pointer;color:#444;";

	function closeCard(rememberDismiss: boolean) {
		if (rememberDismiss) remember(window.sessionStorage, dismissKey);
		card.remove();
	}

	dismiss.addEventListener("click", () => closeCard(true));
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		void (async () => {
			const email = String(input.value || "").trim();
			if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
				feedback.textContent = copy.invalid;
				feedback.style.color = "#8a1f11";
				return;
			}
			if (!consent.checked) {
				feedback.textContent = copy.consentRequired;
				feedback.style.color = "#8a1f11";
				return;
			}
			if (String(trap.value || "").trim()) {
				remember(window.localStorage, savedKey);
				closeCard(false);
				return;
			}
			submit.disabled = true;
			feedback.textContent = "";
			try {
				const secret = signingSecret();
				const timestamp = Math.floor(Date.now() / 1000);
				const handle = String(context.productHandle || "").trim();
				const canonical = [
					`shop_domain=${context.shopDomain}`,
					`public_id=${context.publicId}`,
					`timestamp=${timestamp}`,
					`email=${email.toLowerCase()}`,
					`product_handle=${handle}`,
				].join("|");
				const signature = secret ? await hmacSha256Hex(secret, canonical) : "";
				const endpoint =
					(window as Window & { __OMAFIT_EMAIL_CAPTURE_ENDPOINT__?: string }).__OMAFIT_EMAIL_CAPTURE_ENDPOINT__ ||
					`${context.appBaseUrl.replace(/\/$/, "")}/api/widget/email-capture`;
				const response = await fetch(endpoint, {
					method: "POST",
					credentials: "omit",
					mode: "cors",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						shop_domain: context.shopDomain,
						public_id: context.publicId,
						timestamp,
						signature,
						email,
						product_handle: handle,
						product_title: String(context.productName || "").slice(0, 200),
						product_url: String(window.location.href || "").split("#")[0],
						company: trap.value || "",
						consent: true,
					}),
				});
				const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
				if (!response.ok || !payload.ok) {
					feedback.textContent = payload?.error === "invalid_email" ? copy.invalid : copy.error;
					feedback.style.color = "#8a1f11";
					submit.disabled = false;
					return;
				}
				remember(window.localStorage, savedKey);
				feedback.textContent = copy.success;
				feedback.style.color = "#1f6b3a";
				window.setTimeout(() => closeCard(false), 1400);
			} catch {
				feedback.textContent = copy.error;
				feedback.style.color = "#8a1f11";
				submit.disabled = false;
			}
		})();
	});

	form.appendChild(trap);
	form.appendChild(input);
	form.appendChild(submit);
	card.appendChild(dismiss);
	card.appendChild(title);
	card.appendChild(hint);
	card.appendChild(form);
	card.appendChild(consentLabel);
	card.appendChild(feedback);
	document.body.appendChild(card);
	input.focus();
}
