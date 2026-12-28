export const LEGACY_PRODUCT_GALLERY_SELECTORS = [
	'[data-store^="product-image-"] img',
	".js-swiper-product img",
	".js-product-slide img",
	".js-product-slide-img",
	".product-slider-image",
	".product-detail-slider img",
	".js-product-thumb img",
	'[data-fancybox="product-gallery"] img',
] as const;

const BLOCKED_IMAGE_PATTERNS = [
	/assets\.pinterest\.com/i,
	/\/PinExt\.(png|gif|jpg|webp)/i,
	/(^|[/.])(facebook|fbcdn|twitter|twimg|whatsapp|instagram|tiktok)\./i,
	/google-analytics|googletagmanager|doubleclick/i,
	/\/(spacer|blank|pixel|loading|spinner)\.(gif|png|svg)$/i,
	/\.svg(\?|$)/i,
];

export type LegacyImageElementLike = {
	getAttribute: (name: string) => string | null;
	currentSrc?: string;
};

export type LegacyMetaElementLike = {
	content?: string;
	getAttribute?: (name: string) => string | null;
};

export type LegacyImageDocumentLike = {
	querySelector: (selector: string) => LegacyMetaElementLike | null;
	querySelectorAll: (selector: string) => ArrayLike<LegacyImageElementLike>;
};

function stripUrlHashAndQuery(rawUrl: string): string {
	return rawUrl.split("#")[0].split("?")[0].replace(/\/+$/, "");
}

function normalizeImageUrl(rawValue: string): string {
	const trimmed = String(rawValue || "").trim();
	if (!trimmed) return "";
	if (trimmed.startsWith("//")) return `https:${trimmed}`;
	if (!/^https?:\/\//i.test(trimmed)) return "";
	return trimmed;
}

function isDisallowedImageUrl(url: string, pageHref: string): boolean {
	if (!url) return true;
	const cleanPage = stripUrlHashAndQuery(String(pageHref || "").trim());
	if (cleanPage && stripUrlHashAndQuery(url) === cleanPage) {
		return true;
	}
	return BLOCKED_IMAGE_PATTERNS.some((pattern) => pattern.test(url));
}

function extractImageCandidateFromElement(image: LegacyImageElementLike): string {
	const rawSrc = String(image.getAttribute("src") || "").trim();
	const rawDataSrc = String(image.getAttribute("data-src") || "").trim();
	const rawDataZoom = String(image.getAttribute("data-zoom") || "").trim();
	const rawCurrentSrc = rawSrc ? String(image.currentSrc || "").trim() : "";

	for (const candidate of [rawDataZoom, rawCurrentSrc, rawSrc, rawDataSrc]) {
		const normalized = normalizeImageUrl(candidate);
		if (normalized) return normalized;
	}
	return "";
}

/**
 * Coleta apenas imagens reais da galeria do produto + meta og:image,
 * ignorando `<img src="">` (cujo `.src` resolve para `window.location.href`),
 * URLs iguais à própria página e ícones/widgets externos (ex.: Pinterest).
 */
export function collectLegacyProductImages(
	doc: LegacyImageDocumentLike | null | undefined = typeof document !== "undefined"
		? (document as unknown as LegacyImageDocumentLike)
		: null,
	pageHref: string = typeof window !== "undefined" ? window.location.href : "",
	limit = 8,
): string[] {
	if (!doc) return [];

	const rawCandidates: string[] = [];

	const ogSecure = doc.querySelector('meta[property="og:image:secure_url"]');
	const ogImage = doc.querySelector('meta[property="og:image"]');
	for (const meta of [ogSecure, ogImage]) {
		const content = String(meta?.content || meta?.getAttribute?.("content") || "").trim();
		const normalized = normalizeImageUrl(content);
		if (normalized) rawCandidates.push(normalized);
	}

	const gallerySelector = LEGACY_PRODUCT_GALLERY_SELECTORS.join(", ");
	const galleryImages = doc.querySelectorAll(gallerySelector);
	for (let i = 0; i < galleryImages.length; i += 1) {
		const candidate = extractImageCandidateFromElement(galleryImages[i]);
		if (candidate) rawCandidates.push(candidate);
	}

	const seen = new Set<string>();
	const result: string[] = [];
	for (const candidate of rawCandidates) {
		if (isDisallowedImageUrl(candidate, pageHref)) continue;
		const dedupeKey = candidate.replace(/^http:\/\//i, "https://");
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		result.push(candidate);
		if (result.length >= limit) break;
	}

	return result;
}
