import { normalizeWidgetFontMode, resolveStorefrontWidgetFont } from "./shared/storeFont";
import { resolveCollectionHandleForStorefront, shouldUseFootwearWidget } from "./shared/widgetFootwearRouting";
import { getLegacyStorefrontAppBaseUrl, OMAFIT_APP_BASE_URL_DEFAULT } from "./shared/omafitAppBaseUrl";
import { isCategoryExcluded, mergeCategoryTokens } from "./shared/categoryExclusion";
import { readStorefrontCategoryTokensFromDom } from "./shared/storefrontCategoryDom";
import { collectLegacyProductImages } from "./shared/legacyProductImages";
import { resolveLegacyVariantId } from "./shared/legacyVariantId";
import {
	readCurrentCartCountFromDom,
	refreshNuvemshopCartCount,
} from "./shared/nuvemshopCartCount";
import { isNubeSdkActiveOnPage, watchNubeSdkCoexistence } from "./shared/nubeSdkDetection";
import {
	allowNextProductFormSubmit,
	claimStorefrontCartAdd,
	installStorefrontCartGuards,
	releaseStorefrontCartAdd,
	suppressProductFormSubmit,
} from "./shared/storefrontCartGuard";

installStorefrontCartGuards();

type LegacyStorefrontConfig = {
	link_text: string;
	store_logo?: string | null;
	primary_color?: string;
	font_mode?: "store" | "omafit" | string | null;
	widget_enabled: boolean;
	excluded_collections?: string[];
};

type LegacyStorefrontResponse = {
	config?: LegacyStorefrontConfig | null;
	widgetUrl?: string | null;
	publicId?: string | null;
	footwear_collection_handles?: string[];
	size_charts_count?: number;
	footwear_rows_count?: number;
	footwear_rows_missing_handle?: boolean;
	storefront_sdk_enabled?: boolean;
};

type LegacyStoreContext = {
	id: string;
	domain: string;
};

type LegacyProductContext = {
	name: string;
	handle: string;
	productId: string;
	variantId: string;
	imageUrl: string;
	imageUrls: string[];
};

declare global {
	interface Window {
		LS?: {
			store?: {
				id?: number | string;
				url?: string;
				custom_url?: string;
			};
		};
		OMAFIT_COLLECTION_HANDLE?: string;
	}
}

const CTA_WRAPPER_ID = "omafit-legacy-footwear-wrapper";
const CTA_BUTTON_ID = "omafit-legacy-footwear-button";
const MODAL_ID = "omafit-legacy-footwear-modal";
const STYLE_ID = "omafit-legacy-footwear-style";

function debugLog(message: string, data: Record<string, unknown>, hypothesisId: string) {
	console.info("[Omafit Legacy Footwear Debug]", hypothesisId, message, data);
}

function getAppBaseUrl(): string {
	return getLegacyStorefrontAppBaseUrl();
}

function getStoreContext(): LegacyStoreContext | null {
	const store = window.LS?.store;
	const id = String(store?.id || "").trim();
	const domain = String(store?.custom_url || store?.url || window.location.hostname).trim();
	if (!id || !domain) return null;
	return { id, domain };
}

function getProductContext(): LegacyProductContext | null {
	const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href || window.location.href;
	const handle = canonical.split("/produtos/")[1]?.replace(/\/+$/, "") || "";
	const name =
		document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content ||
		document.querySelector("h1")?.textContent?.trim() ||
		document.title;
	const addToCartFallback = document.querySelector<HTMLInputElement>('input[name="add_to_cart"]')?.value?.trim() || "";
	const productId =
		document.querySelector<HTMLFormElement>('[data-store^="product-form-"]')
			?.getAttribute("data-store")
			?.replace("product-form-", "")
			?.trim() || addToCartFallback;
	const variantId = resolveLegacyVariantId(document, window, productId);
	const imageCandidates = collectLegacyProductImages(document, window.location.href, 8);
	if (!handle || !name) return null;
	return {
		name,
		handle,
		productId,
		variantId,
		imageUrl: imageCandidates[0] || "",
		imageUrls: imageCandidates,
	};
}

async function loadConfig(appBaseUrl: string, storeId: string) {
	const store = getStoreContext();
	const themeName = String(window.LS?.theme?.name || "").trim();
	const themeQuery = themeName ? `&theme=${encodeURIComponent(themeName)}` : "";
	const endpoint = `${appBaseUrl}/api/storefront/widget-config?store_id=${encodeURIComponent(storeId)}&store_domain=${encodeURIComponent(store?.domain || "")}${themeQuery}`;
	try {
		debugLog("load_config_start", { endpoint, storeId }, "F1");
		const response = await fetch(endpoint, { mode: "cors" });
		if (!response.ok) throw new Error(`request failed: ${response.status}`);
		const data = (await response.json()) as LegacyStorefrontResponse;
		const config = data.config || {
			link_text: "Ver meu tamanho ideal (cal├ºados)",
			widget_enabled: true,
			primary_color: "#810707",
		};
		const footwearHandles = Array.isArray(data.footwear_collection_handles)
			? data.footwear_collection_handles.map((h) => String(h || "").trim()).filter(Boolean)
			: [];
		const sizeChartsCount = Number(data.size_charts_count ?? 0) || 0;
		const footwearRowsCount = Number(data.footwear_rows_count ?? 0) || 0;
		const footwearRowsMissingHandle = Boolean(data.footwear_rows_missing_handle);
		debugLog(
			"load_config_success",
			{
				storeId,
				widgetEnabled: config.widget_enabled,
				widgetUrl: String(data.widgetUrl || `${appBaseUrl}/widget.html`),
				footwearHandlesCount: footwearHandles.length,
				footwearHandlesSample: footwearHandles.slice(0, 8),
				sizeChartsCount,
				footwearRowsCount,
				footwearRowsMissingHandle,
				...(footwearRowsMissingHandle
					? {
							hint:
								"No admin Omafit, abra a tabela de cal├ºados e preencha o handle da cole├º├úo com o mesmo slug da URL na Nuvemshop (ex.: tenis-classico).",
						}
					: {}),
			},
			"F1",
		);
		return {
			config,
			widgetUrl: String(data.widgetUrl || `${appBaseUrl}/widget.html`),
			publicId: String(data.publicId || ""),
			footwearCollectionHandles: footwearHandles,
			storefrontSdkEnabled: data.storefront_sdk_enabled === true,
		};
	} catch (error) {
		debugLog(
			"load_config_error",
			{
				storeId,
				error: error instanceof Error ? error.message : String(error),
			},
			"F1",
		);
		return {
			config: {
				link_text: "Ver meu tamanho ideal (cal├ºados)",
				widget_enabled: true,
				primary_color: "#810707",
			},
			widgetUrl: `${appBaseUrl}/widget.html`,
			publicId: "",
			footwearCollectionHandles: [] as string[],
			storefrontSdkEnabled: false,
		};
	}
}

function buildFootwearBaseUrl(baseUrl: string): string {
	try {
		const url = new URL(baseUrl);
		url.pathname = "/widget-footwear.html";
		return url.toString();
	} catch {
		return `${OMAFIT_APP_BASE_URL_DEFAULT}/widget-footwear.html`;
	}
}

function buildWidgetUrl(
	baseUrl: string,
	store: LegacyStoreContext,
	product: LegacyProductContext,
	config: LegacyStorefrontConfig,
	publicId: string | null | undefined,
	collectionHandle: string,
) {
	const widgetUrl = new URL(buildFootwearBaseUrl(baseUrl));
	widgetUrl.searchParams.set("platform", "nuvemshop");
	widgetUrl.searchParams.set("store_id", store.id);
	widgetUrl.searchParams.set("store_domain", store.domain);
	widgetUrl.searchParams.set("product_id", product.productId || product.variantId || product.handle);
	widgetUrl.searchParams.set("variant_id", product.variantId || "");
	widgetUrl.searchParams.set("product_name", product.name);
	widgetUrl.searchParams.set("product_handle", product.handle);
	if (collectionHandle) widgetUrl.searchParams.set("collection_handle", collectionHandle);
	if (product.imageUrl) widgetUrl.searchParams.set("product_image", product.imageUrl);
	if (product.imageUrls.length) {
		widgetUrl.searchParams.set("product_images", JSON.stringify(product.imageUrls));
	}
	if (publicId) widgetUrl.searchParams.set("public_id", publicId);
	if (config.store_logo) widgetUrl.searchParams.set("store_logo", config.store_logo);
	if (config.primary_color) widgetUrl.searchParams.set("primary_color", config.primary_color);
	const fontMode = normalizeWidgetFontMode(config.font_mode);
	const storeFont = resolveStorefrontWidgetFont(fontMode);
	if (storeFont) {
		widgetUrl.searchParams.set("store_font", storeFont);
		widgetUrl.searchParams.set("fontFamily", storeFont);
	}
	return widgetUrl.toString();
}

function getCurrentVariantId() {
	return document.querySelector<HTMLInputElement>('input[name="add_to_cart"]')?.value?.trim() || "";
}

function normalizeText(value: string) {
	return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

type OmafitBridgeLanguage = "pt" | "es" | "en";

const OMAFIT_SIZE_MESSAGES: Record<OmafitBridgeLanguage, { unavailable: string; choose: string }> = {
	pt: {
		unavailable: "Escolha um tamanho disponível antes de adicionar ao carrinho.",
		choose: "Escolha um tamanho antes de adicionar ao carrinho.",
	},
	es: {
		unavailable: "Elige una talla disponible antes de agregar al carrito.",
		choose: "Elige una talla antes de agregar al carrito.",
	},
	en: {
		unavailable: "Choose an available size before adding to cart.",
		choose: "Choose a size before adding to cart.",
	},
};

/** Idioma do provador enviado no pedido; se faltar, idioma da página; padrão pt. */
function resolveBridgeLanguage(message: unknown): OmafitBridgeLanguage {
	const data = (message || {}) as { metadata?: { language?: unknown }; language?: unknown };
	const candidates = [
		data.metadata?.language,
		data.language,
		typeof document !== "undefined" ? document.documentElement?.lang : "",
	];
	for (const candidate of candidates) {
		const lang = String(candidate || "").trim().toLowerCase().split(/[-_]/)[0];
		if (lang === "pt" || lang === "es" || lang === "en") return lang;
	}
	return "pt";
}

function omafitSizeMessage(key: "unavailable" | "choose", message: unknown): string {
	return OMAFIT_SIZE_MESSAGES[resolveBridgeLanguage(message)][key];
}

function productFormHasSizeOptions() {
	const form = findProductForm();
	if (!form) return false;
	for (const select of Array.from(form.querySelectorAll<HTMLSelectElement>("select"))) {
		const label = normalizeText(
			select.getAttribute("aria-label") || select.closest("label")?.textContent || select.name || "",
		);
		if (label.includes("tamanho") || label.includes("size") || label.includes("talle") || label.includes("talla")) return true;
	}
	const variants = window.LS?.product?.variants;
	if (Array.isArray(variants) && variants.length > 1) {
		return variants.some((v) => Array.isArray(v?.values) && (v.values as unknown[]).length > 0);
	}
	return Boolean(
		form.querySelector('[data-variant="Tamanho"], [data-variant="tamanho"], .js-product-variants-group [name*="Tamanho"]'),
	);
}

function findProductForm() {
	return (
		document.querySelector<HTMLFormElement>(".js-product-form") ||
		document.querySelector<HTMLFormElement>('[data-store^="product-form-"]')
	);
}

function trySelectSizeOption(desiredSize: string) {
	const normalizedDesiredSize = normalizeText(desiredSize);
	if (!normalizedDesiredSize) return false;
	const form = findProductForm();
	if (!form) return false;
	const selects = Array.from(form.querySelectorAll<HTMLSelectElement>("select"));
	for (const select of selects) {
		const option = Array.from(select.options).find((item) => {
			const haystack = normalizeText(`${item.label} ${item.text} ${item.value}`);
			return haystack === normalizedDesiredSize;
		});
		if (option) {
			select.value = option.value;
			select.dispatchEvent(new Event("change", { bubbles: true }));
			return true;
		}
	}
	return false;
}

function postCartResult(ok: boolean, message: string) {
	const iframe = document.querySelector<HTMLIFrameElement>(`#${MODAL_ID} iframe`);
	if (!iframe?.contentWindow) return;
	iframe.contentWindow.postMessage({ type: "omafit-add-to-cart-result", ok, message }, "*");
}

function addProductToCartOnce(form: HTMLFormElement): boolean {
	const quantity = form.querySelector<HTMLInputElement>("input[name='quantity'], .js-quantity-input");
	if (quantity) quantity.value = "1";
	const ls = window.LS as { addToCartEnhanced?: (form: HTMLFormElement) => unknown };
	if (typeof ls?.addToCartEnhanced === "function") {
		void ls.addToCartEnhanced(form);
		return true;
	}
	const submitButton =
		form.querySelector<HTMLElement>(".js-prod-submit-form") ||
		form.querySelector<HTMLElement>("button[type='submit']") ||
		form.querySelector<HTMLElement>("input[type='submit']");
	if (!submitButton) return false;
	allowNextProductFormSubmit();
	submitButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	return true;
}

function attachMessageBridge() {
	const guard = window as Window & {
		__omafitFootwearBridgeAttached?: boolean;
		__omafitSdkActive?: boolean;
	};
	if (guard.__omafitFootwearBridgeAttached) return;
	guard.__omafitFootwearBridgeAttached = true;
	window.addEventListener("message", (event) => {
		if (event.data?.type !== "omafit-add-to-cart-request") return;
		if (guard.__omafitSdkActive || isNubeSdkActiveOnPage()) return;
		const requestId = String(event.data?.requestId || "").trim();
		if (!claimStorefrontCartAdd(requestId)) return;
		suppressProductFormSubmit();
		const desiredSize = String(event.data?.selection?.recommended_size || "").trim();
		const sizeConfirmed = event.data?.selection?.size_confirmed === true;
		const sizeMatched = desiredSize ? trySelectSizeOption(desiredSize) : false;
		if (desiredSize && !sizeMatched && (sizeConfirmed || productFormHasSizeOptions())) {
			// O tamanho pedido não existe ou está indisponível: não adiciona o tamanho marcado na página.
			releaseStorefrontCartAdd();
			postCartResult(false, omafitSizeMessage("unavailable", event.data));
			return;
		}
		if (!desiredSize && sizeConfirmed) {
			releaseStorefrontCartAdd();
			postCartResult(false, omafitSizeMessage("choose", event.data));
			return;
		}
		const cartCountBefore = readCurrentCartCountFromDom(document);
		const form = findProductForm();
		const beforeVariantId = getCurrentVariantId();
		window.setTimeout(() => {
			if (form && addProductToCartOnce(form)) {
				releaseStorefrontCartAdd();
				void refreshNuvemshopCartCount(window, { previousCount: cartCountBefore });
				postCartResult(
					true,
					sizeMatched
						? "Produto adicionado ao carrinho com o tamanho recomendado."
						: beforeVariantId
							? "Produto adicionado ao carrinho com a seleção atual da página."
							: "Omafit enviou a solicitação para o carrinho.",
				);
				return;
			}
			releaseStorefrontCartAdd();
			postCartResult(false, "Nao foi possivel localizar o formulario de compra.");
		}, sizeMatched ? 500 : 120);
	});
}

function ensureStyles(primaryColor: string) {
	if (document.getElementById(STYLE_ID)) return;
	const style = document.createElement("style");
	style.id = STYLE_ID;
	style.textContent = `
#${CTA_WRAPPER_ID} { width: 100%; margin-top: 12px; }
#${CTA_BUTTON_ID} {
  width: 100%; border: 1px solid ${primaryColor || "#810707"}; background: transparent; color: ${primaryColor || "#810707"};
  border-radius: 10px; padding: 12px 16px; font-size: 14px; font-weight: 700; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 10px;
}
#${CTA_BUTTON_ID} img { width: 20px; height: 20px; object-fit: contain; border-radius: 4px; }
#${CTA_BUTTON_ID}:hover { opacity: 0.9; }
#${MODAL_ID} {
  position: fixed;
  inset: 0;
  background: rgba(17, 24, 39, 0.56);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 99999;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  will-change: opacity;
  transition: opacity 300ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 300ms;
}
#${MODAL_ID}[hidden] {
  display: none;
}
#${MODAL_ID}.is-open {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 300ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
}
#${MODAL_ID}.is-closing {
  opacity: 0;
  pointer-events: none;
  transition: opacity 240ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 240ms;
}
#${MODAL_ID} .omafit-modal-card {
  width: min(960px, 100%);
  height: min(760px, 100%);
  background: #fff;
  border-radius: 24px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  box-shadow: 0 24px 64px -16px rgba(0, 0, 0, 0.22);
  overflow: hidden;
  position: relative;
  opacity: 0;
  transform: translate3d(0, 14px, 0) scale(0.975);
  will-change: opacity, transform;
  transition:
    opacity 300ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
#${MODAL_ID}.is-open .omafit-modal-card {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}
#${MODAL_ID}.is-closing .omafit-modal-card {
  opacity: 0;
  transform: translate3d(0, 10px, 0) scale(0.985);
  transition:
    opacity 220ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
#${MODAL_ID} .omafit-modal-close {
  position: absolute;
  top: 10px;
  right: 10px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #1D1D1F;
  width: 32px;
  height: 32px;
  border-radius: 999px;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  z-index: 4;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
#${MODAL_ID} .omafit-modal-close:hover {
  transform: scale(1.05);
}
#${MODAL_ID} .omafit-modal-close:active {
  transform: scale(0.96);
}
#${MODAL_ID} .omafit-modal-loader {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  opacity: 1;
  pointer-events: none;
  will-change: opacity;
  transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
#${MODAL_ID} .omafit-modal-loader.is-hidden {
  opacity: 0;
}
#${MODAL_ID} .omafit-modal-spinner {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 2px solid rgba(29, 29, 31, 0.12);
  border-top-color: rgba(29, 29, 31, 0.72);
  animation: omafit-nuvem-spin 0.75s linear infinite;
}
@keyframes omafit-nuvem-spin {
  to { transform: rotate(360deg); }
}
#${MODAL_ID} iframe {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
  background: #fff;
  opacity: 0;
  will-change: opacity;
  transition: opacity 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
#${MODAL_ID} iframe.is-ready {
  opacity: 1;
}
@media (max-width: 768px) {
  #${MODAL_ID} {
    inset: 0;
    width: 100%;
    height: 100vh;
    height: 100dvh;
    padding: 0;
    background: #fff;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  #${MODAL_ID} .omafit-modal-card {
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    border-radius: 0;
    border: 0;
    box-shadow: none;
    transform: translate3d(0, 24px, 0);
  }
  #${MODAL_ID}.is-open .omafit-modal-card {
    transform: translate3d(0, 0, 0);
  }
  #${MODAL_ID}.is-closing .omafit-modal-card {
    transform: translate3d(0, 18px, 0);
  }
  #${MODAL_ID} .omafit-modal-close {
    top: calc(12px + env(safe-area-inset-top, 0px));
    right: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  #${MODAL_ID},
  #${MODAL_ID}.is-open,
  #${MODAL_ID}.is-closing,
  #${MODAL_ID} .omafit-modal-card,
  #${MODAL_ID}.is-open .omafit-modal-card,
  #${MODAL_ID}.is-closing .omafit-modal-card,
  #${MODAL_ID} .omafit-modal-close,
  #${MODAL_ID} .omafit-modal-loader,
  #${MODAL_ID} iframe {
    transition: none !important;
    animation: none !important;
  }
  #${MODAL_ID} .omafit-modal-card,
  #${MODAL_ID}.is-open .omafit-modal-card,
  #${MODAL_ID}.is-closing .omafit-modal-card {
    transform: none !important;
  }
}
`;
	document.head.appendChild(style);
}

function getMountTarget() {
	const buyContainer = document.querySelector<HTMLElement>(".js-buy-button-container");
	if (!buyContainer) return null;
	return buyContainer.closest(".row") || buyContainer;
}

let footwearModalCloseTimer: number | null = null;
let footwearModalReadyFallbackTimer: number | null = null;

function revealFootwearIframe(modal: HTMLElement) {
	if (footwearModalReadyFallbackTimer !== null) {
		window.clearTimeout(footwearModalReadyFallbackTimer);
		footwearModalReadyFallbackTimer = null;
	}
	const iframe = modal.querySelector("iframe");
	const loader = modal.querySelector(".omafit-modal-loader");
	window.requestAnimationFrame(() => {
		if (iframe instanceof HTMLIFrameElement) iframe.classList.add("is-ready");
		if (loader instanceof HTMLElement) loader.classList.add("is-hidden");
	});
}

function closeFootwearModal(modal: HTMLElement) {
	if (modal.hidden || modal.classList.contains("is-closing")) return;
	if (footwearModalCloseTimer !== null) {
		window.clearTimeout(footwearModalCloseTimer);
		footwearModalCloseTimer = null;
	}
	const prefersReduced =
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const finish = () => {
		modal.classList.remove("is-open", "is-closing");
		modal.hidden = true;
		document.body.style.overflow = "";
		document.documentElement.style.overflow = "";
	};
	if (prefersReduced) {
		finish();
		return;
	}
	modal.classList.remove("is-open");
	modal.classList.add("is-closing");
	footwearModalCloseTimer = window.setTimeout(() => {
		footwearModalCloseTimer = null;
		finish();
	}, 260);
}

function ensureModal(widgetUrl: string) {
	let modal = document.getElementById(MODAL_ID);
	if (!modal) {
		modal = document.createElement("div");
		modal.id = MODAL_ID;
		modal.hidden = true;
		modal.innerHTML = `
      <div class="omafit-modal-card" role="dialog" aria-modal="true" aria-label="Omafit Calçados">
        <button type="button" class="omafit-modal-close" aria-label="Fechar">×</button>
        <div class="omafit-modal-loader" aria-hidden="true"><span class="omafit-modal-spinner"></span></div>
        <iframe aria-label="Omafit Calçados" src="" allow="identity-credentials-get; camera *; microphone *; fullscreen *"></iframe>
      </div>
    `;
		document.body.appendChild(modal);
		const boundModal = modal;
		const closeModal = () => closeFootwearModal(boundModal);
		boundModal.addEventListener("click", (event) => {
			if (event.target === boundModal) closeModal();
		});
		boundModal.querySelector(".omafit-modal-close")?.addEventListener("click", closeModal);
		window.addEventListener("keydown", (event) => {
			if (event.key === "Escape" && !boundModal.hidden) closeModal();
		});
		window.addEventListener("message", (event) => {
			const data = event.data as { type?: string } | null;
			if (!data || data.type !== "omafit-embed-ready") return;
			const iframeEl = boundModal.querySelector("iframe");
			if (iframeEl instanceof HTMLIFrameElement && event.source === iframeEl.contentWindow) {
				revealFootwearIframe(boundModal);
			}
		});
	}
	const iframe = modal.querySelector("iframe");
	const loader = modal.querySelector(".omafit-modal-loader");
	if (iframe instanceof HTMLIFrameElement) {
		if (iframe.src !== widgetUrl) {
			iframe.classList.remove("is-ready");
			if (loader instanceof HTMLElement) loader.classList.remove("is-hidden");
			iframe.src = widgetUrl;
			iframe.addEventListener(
				"load",
				() => {
					if (modal) window.setTimeout(() => revealFootwearIframe(modal), 120);
				},
				{ once: true },
			);
			if (footwearModalReadyFallbackTimer !== null) {
				window.clearTimeout(footwearModalReadyFallbackTimer);
			}
			footwearModalReadyFallbackTimer = window.setTimeout(() => {
				if (modal) revealFootwearIframe(modal);
			}, 3500);
		} else {
			revealFootwearIframe(modal);
		}
	}
	return modal;
}

function renderButton(
	store: LegacyStoreContext,
	product: LegacyProductContext,
	config: LegacyStorefrontConfig,
	widgetBaseUrl: string,
	publicId: string | null | undefined,
	footwearCollectionHandles: string[],
) {
	if (config.widget_enabled === false) {
		debugLog("render_skipped_disabled", { storeId: store.id }, "F2");
		document.getElementById(CTA_WRAPPER_ID)?.remove();
		return;
	}
	if (isCategoryExcluded(readStorefrontCategoryTokensFromDom(), config.excluded_collections || [])) {
		debugLog("render_skipped_excluded_category", { storeId: store.id, productHandle: product.handle }, "F2");
		document.getElementById(CTA_WRAPPER_ID)?.remove();
		return;
	}
	const collectionHandle = resolveCollectionHandleForStorefront(footwearCollectionHandles, product.handle);
	const isFootwearContext = shouldUseFootwearWidget(
		collectionHandle,
		product.handle,
		footwearCollectionHandles,
	);
	const hasFootwearRules = footwearCollectionHandles.length > 0;
	const shouldRenderFootwearButton = !hasFootwearRules || isFootwearContext;
	debugLog(
		"render_decision_context",
		{
			storeId: store.id,
			productHandle: product.handle,
			collectionHandle,
			footwearHandlesCount: footwearCollectionHandles.length,
			footwearHandlesSample: footwearCollectionHandles.slice(0, 8),
			isFootwearContext,
			hasFootwearRules,
			shouldRenderFootwearButton,
		},
		"F2",
	);
	if (!shouldRenderFootwearButton) {
		debugLog(
			"render_skipped_non_footwear_context",
			{
				storeId: store.id,
				productHandle: product.handle,
				collectionHandle,
				hasFootwearRules,
			},
			"F2",
		);
		return;
	}
	const mountTarget = getMountTarget();
	if (!mountTarget) {
		debugLog("render_missing_mount", { selector: ".js-buy-button-container" }, "F2");
		return;
	}
	const widgetUrl = buildWidgetUrl(widgetBaseUrl, store, product, config, publicId, collectionHandle);
	ensureStyles(config.primary_color || "#810707");
	let wrapper = document.getElementById(CTA_WRAPPER_ID);
	if (!wrapper) {
		wrapper = document.createElement("div");
		wrapper.id = CTA_WRAPPER_ID;
		wrapper.innerHTML = `<button id="${CTA_BUTTON_ID}" type="button"></button>`;
		mountTarget.insertAdjacentElement("afterend", wrapper);
	}
	const button = wrapper.querySelector<HTMLButtonElement>(`#${CTA_BUTTON_ID}`);
	if (!button) return;
	button.innerHTML = `<span>${config.link_text || "Ver meu tamanho ideal (calçados)"}</span>`;
	button.onclick = () => {
		if (footwearModalCloseTimer !== null) {
			window.clearTimeout(footwearModalCloseTimer);
			footwearModalCloseTimer = null;
		}
		const modal = ensureModal(widgetUrl);
		modal.classList.remove("is-closing");
		modal.hidden = false;
		document.body.style.overflow = "hidden";
		document.documentElement.style.overflow = "hidden";
		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				modal.classList.add("is-open");
			});
		});
	};
	debugLog(
		"render_button_complete",
		{
			storeId: store.id,
			productHandle: product.handle,
			collectionHandle,
			widgetUrl,
		},
		"F2",
	);
}

function renderButtonWithRetries(
	store: LegacyStoreContext,
	product: LegacyProductContext,
	config: LegacyStorefrontConfig,
	widgetBaseUrl: string,
	publicId: string | null | undefined,
	footwearCollectionHandles: string[],
) {
	const maxAttempts = 8;
	const baseDelayMs = 450;
	let attempt = 0;

	const tryRender = () => {
		if (isNubeSdkActiveOnPage()) {
			document.getElementById(CTA_WRAPPER_ID)?.remove();
			return;
		}
		attempt += 1;
		const before = Boolean(document.getElementById(CTA_BUTTON_ID));
		renderButton(
			store,
			product,
			config,
			widgetBaseUrl,
			publicId,
			footwearCollectionHandles,
		);
		const after = Boolean(document.getElementById(CTA_BUTTON_ID));
		if (after || attempt >= maxAttempts) {
			debugLog(
				"render_retry_complete",
				{ attempt, rendered: after, alreadyExisted: before, maxAttempts },
				"F3",
			);
			return;
		}
		window.setTimeout(tryRender, baseDelayMs * attempt);
	};

	tryRender();
}

async function init() {
	const store = getStoreContext();
	const product = getProductContext();
	debugLog(
		"legacy_footwear_init",
		{
			href: window.location.href,
			storeId: store?.id || null,
			storeDomain: store?.domain || null,
			productHandle: product?.handle || null,
			hasProductForm: Boolean(document.querySelector(".js-product-form")),
			hasBuyContainer: Boolean(document.querySelector(".js-buy-button-container")),
		},
		"F0",
	);
	if (!store || !product) {
		debugLog("legacy_footwear_missing_context", { hasStore: Boolean(store), hasProduct: Boolean(product) }, "F0");
		return;
	}
	const appBaseUrl = getAppBaseUrl();
	const { config, widgetUrl, publicId, footwearCollectionHandles, storefrontSdkEnabled } =
		await loadConfig(appBaseUrl, store.id);
	if (isNubeSdkActiveOnPage()) {
		document.getElementById(CTA_WRAPPER_ID)?.remove();
		debugLog(
			"legacy_footwear_init_skipped_sdk_active",
			{
				storeId: store.id,
				themeName: String(window.LS?.theme?.name || "").trim() || null,
				apiStorefrontSdkEnabled: storefrontSdkEnabled,
			},
			"F0",
		);
		return;
	}
	watchNubeSdkCoexistence(() => {
		document.getElementById(CTA_WRAPPER_ID)?.remove();
		debugLog("legacy_footwear_unmounted_nubesdk_detected", { storeId: store.id }, "F0");
	});
	let apiCategoryTokens: string[] = [];
	try {
		const params = new URLSearchParams({ store_id: store.id });
		if (product.productId) params.set("product_id", product.productId);
		if (product.handle) params.set("product_handle", product.handle);
		const catRes = await fetch(
			`${appBaseUrl}/api/storefront/product-categories?${params.toString()}`,
			{ mode: "cors" },
		);
		if (catRes.ok) {
			const catData = (await catRes.json()) as {
				category_tokens?: string[];
				category_ids?: string[];
				category_handles?: string[];
			};
			apiCategoryTokens = Array.isArray(catData.category_tokens)
				? catData.category_tokens.map((value) => String(value)).filter(Boolean)
				: mergeCategoryTokens(catData.category_ids, catData.category_handles);
		}
	} catch {
		apiCategoryTokens = [];
	}
	const categoryTokens = mergeCategoryTokens(
		readStorefrontCategoryTokensFromDom(),
		apiCategoryTokens,
	);
	if (isCategoryExcluded(categoryTokens, config?.excluded_collections || [])) {
		document.getElementById(CTA_WRAPPER_ID)?.remove();
		debugLog("legacy_footwear_init_excluded_category", { storeId: store.id, productHandle: product.handle, categoryTokens }, "F0");
		return;
	}
	attachMessageBridge();
	renderButtonWithRetries(store, product, config, widgetUrl, publicId, footwearCollectionHandles);
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", () => {
		void init();
	});
} else {
	void init();
}

