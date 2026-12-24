/**
 * Parity helper with `omafit/app/utils/whatsapp-catalog-products.server.js`.
 * Filters Nuvemshop store products by collection/category handles and returns
 * `{ handle, title, imageUrl, productUrl }` items for WhatsApp campaigns.
 */
export function selectWhatsappCampaignCatalogProducts(
	allProducts,
	collectionHandles = [],
	{ storeUrl = "", limit = 40, query = "" } = {},
) {
	const normalizedLimit = Math.min(Math.max(Number(limit) || 40, 1), 50);
	const handleSet = new Set(
		(Array.isArray(collectionHandles) ? collectionHandles : [])
			.map((h) => String(h || "").trim().toLowerCase())
			.filter(Boolean),
	);
	const q = String(query || "").trim().toLowerCase();
	const baseStoreUrl = String(storeUrl || "")
		.trim()
		.replace(/\/+$/, "");

	const unique = new Map();
	for (const product of Array.isArray(allProducts) ? allProducts : []) {
		const handle = String(product?.handle || "").trim();
		if (!handle || unique.has(handle)) continue;

		if (handleSet.size > 0) {
			const productHandles = new Set(
				[
					...(Array.isArray(product?.category_handles) ? product.category_handles : []),
					...(Array.isArray(product?.category_ids) ? product.category_ids : []),
					...(Array.isArray(product?.collections)
						? product.collections.flatMap((c) => [c?.handle, c?.id])
						: []),
				]
					.map((v) => String(v || "").trim().toLowerCase())
					.filter(Boolean),
			);
			let matched = false;
			for (const h of handleSet) {
				if (productHandles.has(h)) {
					matched = true;
					break;
				}
			}
			if (!matched) continue;
		}

		if (q) {
			const title = String(product?.title || "").toLowerCase();
			if (!title.includes(q) && !handle.toLowerCase().includes(q)) continue;
		}

		const firstImage = Array.isArray(product?.images) ? product.images[0] : null;
		const imageUrl = String(
			product?.imageUrl ||
				product?.image_url ||
				(typeof firstImage === "string" ? firstImage : firstImage?.src || firstImage?.url || ""),
		).trim();
		if (!imageUrl) continue;

		const productUrl =
			String(product?.productUrl || product?.canonical_url || product?.url || "").trim() ||
			(baseStoreUrl ? `${baseStoreUrl}/produtos/${handle}` : `/produtos/${handle}`);

		unique.set(handle, {
			handle,
			title: String(product?.title || handle),
			imageUrl,
			productUrl,
		});
		if (unique.size >= normalizedLimit) break;
	}

	return Array.from(unique.values());
}
