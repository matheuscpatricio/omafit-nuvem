export function extractNuvemshopStoreId(storeId, shopDomain = "") {
	const direct = String(storeId || "").trim();
	if (direct) return direct;
	const normalized = String(shopDomain || "")
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, "");
	if (!normalized.startsWith("nuvemshop/")) return "";
	return normalized.slice("nuvemshop/".length).split("/")[0]?.trim() || "";
}

export function isUsableWidgetPublicId(value) {
	const trimmed = String(value || "").trim();
	return Boolean(trimmed && trimmed !== "wgt_pub_default");
}

export function shouldBackfillWidgetKeyDomainAlias(widgetKey, shopKey) {
	const canonical = String(shopKey || "").trim().toLowerCase();
	if (!canonical || !widgetKey?.public_id) return false;
	const existingShopDomain = String(widgetKey.shop_domain || "").trim().toLowerCase();
	const existingDomain = String(widgetKey.domain || "").trim().toLowerCase();
	if (existingShopDomain === canonical || existingDomain === canonical) {
		return false;
	}
	return true;
}

export async function enrichJsonWidgetPublicId(rawBody, resolvePublicId) {
	const payload = JSON.parse(rawBody.toString("utf8") || "{}");
	const incomingPublicId = String(payload.public_id || "").trim();
	if (isUsableWidgetPublicId(incomingPublicId)) {
		return { body: rawBody, changed: false, publicId: incomingPublicId };
	}
	const shopDomain = String(payload.shop_domain || payload.store_domain || "").trim();
	const storeId = extractNuvemshopStoreId(payload.store_id, shopDomain);
	const resolvedPublicId = await resolvePublicId(storeId, shopDomain);
	if (!isUsableWidgetPublicId(resolvedPublicId)) {
		return { body: rawBody, changed: false, publicId: "" };
	}
	payload.public_id = String(resolvedPublicId).trim();
	return {
		body: Buffer.from(JSON.stringify(payload)),
		changed: true,
		publicId: payload.public_id,
	};
}

export function buildTryonStatusUpstreamPath(predictionId, publicId = "") {
	const base = `tryon-status/${encodeURIComponent(String(predictionId || "").trim())}`;
	const cleanPublicId = String(publicId || "").trim();
	if (!isUsableWidgetPublicId(cleanPublicId)) return base;
	return `${base}?public_id=${encodeURIComponent(cleanPublicId)}`;
}
