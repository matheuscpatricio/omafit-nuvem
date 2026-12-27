import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ShoeARWidget } from "./ShoeARWidget";
import { detectWidgetLanguage, type WidgetLanguage } from "./translations";
import { OMAFIT_WIDGET_FONT_FALLBACK, sanitizeFontFamilyForCss } from "../shared/storeFont";
import { isFootwearSizeChart } from "../shared/sizeChartFootwear";
import { parseOptionalBooleanFlag } from "./footwearCaptureGate";

type WidgetConfig = {
	store_logo?: string | null;
	primary_color?: string;
	admin_locale?: string;
	captureEmailEnabled?: boolean;
	captureWhatsappEnabled?: boolean;
	capture_email_enabled?: boolean;
	capture_whatsapp_enabled?: boolean;
};

type SizeRow = {
	size: string;
	[key: string]: string;
};

type ApiChart = {
	collection_handle: string;
	collection_type: "upper" | "lower" | "full" | "footwear";
	collection_elasticity: "structured" | "light_flex" | "flexible" | "high_elasticity" | "";
	measurement_refs: string[];
	sizes: SizeRow[];
};

type ParsedParams = {
	storeId: string;
	storeDomain: string;
	storeName: string;
	productId: string;
	productName: string;
	productHandle: string;
	variantId: string;
	publicId: string;
	productImage: string;
	storeLogo: string;
	primaryColor: string;
	language: WidgetLanguage;
	storeFont: string;
	productDescription: string;
	collectionHandle: string;
};

function decodeValue(value: string | null) {
	if (!value) return "";
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function parseListParam(value: string | null) {
	if (!value) return [];
	try {
		const parsed = JSON.parse(decodeValue(value));
		return Array.isArray(parsed) ? parsed.map((entry) => String(entry || "")).filter(Boolean) : [];
	} catch {
		return [];
	}
}

function deriveStoreName(domain: string): string {
	const normalized = String(domain || "")
		.replace(/^https?:\/\//i, "")
		.replace(/^www\./i, "")
		.split("/")[0]
		.split(":")[0]
		.split(".")[0];
	if (!normalized) return "Omafit";
	return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function normalizeHandle(value: string): string {
	return String(value || "")
		.trim()
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "");
}

function getParams(): ParsedParams {
	const search = new URLSearchParams(window.location.search);
	const storeDomain = decodeValue(search.get("store_domain")) || window.location.hostname;
	const productImages = parseListParam(search.get("product_images"));
	const productImage = decodeValue(search.get("product_image")) || productImages[0] || "";
	return {
		storeId: decodeValue(search.get("store_id")),
		storeDomain,
		storeName: decodeValue(search.get("store_name")) || deriveStoreName(storeDomain),
		productId: decodeValue(search.get("product_id")),
		productName: decodeValue(search.get("product_name")),
		productHandle: decodeValue(search.get("product_handle")),
		variantId: decodeValue(search.get("variant_id")),
		publicId: decodeValue(search.get("public_id")) || decodeValue(search.get("publicId")),
		productImage,
		storeLogo: decodeValue(search.get("store_logo")),
		primaryColor: decodeValue(search.get("primary_color")) || "#810707",
		language: detectWidgetLanguage(
			decodeValue(search.get("language")) ||
				decodeValue(search.get("admin_locale")) ||
				decodeValue(search.get("lang")),
		),
		storeFont: decodeValue(search.get("store_font")),
		productDescription: decodeValue(search.get("product_description")),
		collectionHandle: decodeValue(search.get("collection_handle")),
	};
}

function pickFootwearChart(
	charts: ApiChart[],
	collectionHandle: string,
	productHandle: string,
): ApiChart | null {
	const footwearCharts = charts.filter((chart) => isFootwearSizeChart(chart));
	if (!footwearCharts.length) return null;

	const targetCollection = normalizeHandle(collectionHandle);
	if (targetCollection) {
		const fromCollection = footwearCharts.find(
			(chart) => normalizeHandle(chart.collection_handle) === targetCollection,
		);
		if (fromCollection) return fromCollection;
	}

	const targetProduct = normalizeHandle(productHandle);
	if (targetProduct) {
		const fromProduct = footwearCharts.find(
			(chart) => normalizeHandle(chart.collection_handle) === targetProduct,
		);
		if (fromProduct) return fromProduct;
	}

	return footwearCharts[0] ?? null;
}

export function FootwearWidgetPage() {
	const params = useMemo(() => getParams(), []);
	const [charts, setCharts] = useState<ApiChart[]>([]);
	const [publicId, setPublicId] = useState(params.publicId);
	const [storeLogo, setStoreLogo] = useState(params.storeLogo);
	const [primaryColor, setPrimaryColor] = useState(params.primaryColor);
	const [language, setLanguage] = useState<WidgetLanguage>(params.language);
	const [storeFontFamily, setStoreFontFamily] = useState(
		sanitizeFontFamilyForCss(params.storeFont) || "",
	);

	const [fontMode, setFontMode] = useState<"store" | "omafit">(
		storeFontFamily === OMAFIT_DEFAULT_FONT_FAMILY ? "omafit" : "store",
	);
	const [captureEmailEnabled, setCaptureEmailEnabled] = useState<boolean | undefined>(() => {
		const sp = new URLSearchParams(window.location.search);
		return parseOptionalBooleanFlag(sp.get("captureEmailEnabled") ?? sp.get("capture_email_enabled"));
	});
	const [captureWhatsappEnabled, setCaptureWhatsappEnabled] = useState<boolean | undefined>(() => {
		const sp = new URLSearchParams(window.location.search);
		return parseOptionalBooleanFlag(sp.get("captureWhatsappEnabled") ?? sp.get("capture_whatsapp_enabled"));
	});

	useLayoutEffect(() => {
		const trimmed = storeFontFamily.trim();
		if (trimmed && !trimmed.includes(",")) {
			const linkId = "omafit-footwear-google-font";
			const googleName = trimmed.replace(/ /g, "+");
			const href = `https://fonts.googleapis.com/css2?family=${googleName}:wght@300;400;500;600;700&display=swap`;
			let linkEl = document.getElementById(linkId) as HTMLLinkElement | null;
			if (!linkEl) {
				linkEl = document.createElement("link");
				linkEl.id = linkId;
				linkEl.rel = "stylesheet";
				document.head.appendChild(linkEl);
			}
			if (linkEl.href !== href) linkEl.href = href;
			document.documentElement.style.setProperty("--omafit-store-font", `'${trimmed}', sans-serif`);
			return;
		}
		const stack = trimmed ? trimmed : OMAFIT_WIDGET_FONT_FALLBACK;
		document.documentElement.style.setProperty("--omafit-store-font", stack);
	}, [storeFontFamily]);

	useEffect(() => {
		const fetchBootstrap = async () => {
			if (!params.storeId) return;
			try {
				const [configResponse, chartResponse] = await Promise.all([
					fetch(
						`/api/storefront/widget-config?store_id=${encodeURIComponent(params.storeId)}&store_domain=${encodeURIComponent(params.storeDomain)}`,
					),
					fetch(`/api/size-charts?store_id=${encodeURIComponent(params.storeId)}`),
				]);
				const configPayload = await configResponse.json().catch(() => ({}));
				const chartPayload = await chartResponse.json().catch(() => ({}));

				if (configPayload?.config) {
					const config = configPayload.config as WidgetConfig;
					if (config.primary_color) setPrimaryColor(String(config.primary_color));
					const resolvedStoreLogo = config.store_logo || configPayload?.config?.modal_config?.storeLogo || "";
					if (resolvedStoreLogo) setStoreLogo(String(resolvedStoreLogo));
					if (config.admin_locale) {
						setLanguage(detectWidgetLanguage(String(config.admin_locale)));
					}
					const resolvedMode = normalizeWidgetFontMode((config as Record<string, unknown>).font_mode);
					setFontMode(resolvedMode);
					if (resolvedMode === "omafit") {
						setStoreFontFamily(OMAFIT_DEFAULT_FONT_FAMILY);
					}
				}
				if (configPayload?.publicId) {
					setPublicId(String(configPayload.publicId));
				}
				const cfgEmail = parseOptionalBooleanFlag(
					configPayload?.captureEmailEnabled ??
						configPayload?.config?.captureEmailEnabled ??
						configPayload?.config?.capture_email_enabled,
				);
				const cfgWhatsapp = parseOptionalBooleanFlag(
					configPayload?.captureWhatsappEnabled ??
						configPayload?.config?.captureWhatsappEnabled ??
						configPayload?.config?.capture_whatsapp_enabled,
				);
				if (typeof cfgEmail === "boolean") setCaptureEmailEnabled(cfgEmail);
				if (typeof cfgWhatsapp === "boolean") setCaptureWhatsappEnabled(cfgWhatsapp);
				if (Array.isArray(chartPayload?.charts)) {
					setCharts(chartPayload.charts as ApiChart[]);
				}
			} catch {
				// silent fallback
			}
		};
		void fetchBootstrap();
	}, [params.storeDomain, params.storeId]);

	useEffect(() => {
		const handleMessage = (event: MessageEvent) => {
			if (event.data?.type === "omafit-store-font") {
				if (fontMode === "omafit") return;
				const next = sanitizeFontFamilyForCss(String(event.data.fontFamily || ""));
				if (next) setStoreFontFamily(next);
				return;
			}
			if (event.data?.type === "omafit-context" || event.data?.type === "omafit-config-update") {
				const msgEmail = parseOptionalBooleanFlag(
					event.data.captureEmailEnabled ?? event.data.capture_email_enabled,
				);
				const msgWhatsapp = parseOptionalBooleanFlag(
					event.data.captureWhatsappEnabled ?? event.data.capture_whatsapp_enabled,
				);
				if (typeof msgEmail === "boolean") setCaptureEmailEnabled(msgEmail);
				if (typeof msgWhatsapp === "boolean") setCaptureWhatsappEnabled(msgWhatsapp);
			}
		};
		window.addEventListener("message", handleMessage);
		return () => window.removeEventListener("message", handleMessage);
	}, [fontMode]);

	const selectedChart = useMemo(
		() => pickFootwearChart(charts, params.collectionHandle, params.productHandle),
		[charts, params.collectionHandle, params.productHandle],
	);

	return (
		<ShoeARWidget
			productImage={params.productImage}
			productName={params.productName}
			storeName={params.storeName}
			storeLogo={storeLogo}
			primaryColor={primaryColor}
			language={language}
			chart={selectedChart}
			productId={params.productId}
			storeDomain={params.storeDomain}
			variantId={params.variantId}
			storeId={params.storeId}
			productHandle={params.productHandle}
			collectionElasticity={selectedChart?.collection_elasticity}
			publicId={publicId}
			productDescription={params.productDescription}
			captureEmailEnabled={captureEmailEnabled}
			captureWhatsappEnabled={captureWhatsappEnabled}
		/>
	);
}
