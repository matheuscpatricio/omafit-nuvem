export interface LegacyVariantWindowLike {
	LS?: {
		variants?: Array<{ id?: string | number | null }>;
		product?: {
			id?: string | number | null;
			selected_variant_id?: string | number | null;
			variants?: Array<{ id?: string | number | null }>;
		};
	};
}

export function resolveLegacyVariantId(
	doc: Pick<Document, "querySelector">,
	win: LegacyVariantWindowLike,
	productId: string,
): string {
	const normalizedProductId = String(productId || "").trim();
	const explicitCandidates = [
		doc.querySelector<HTMLInputElement>('input[name="variant_id"]')?.value,
		doc.querySelector<HTMLElement>("[data-variant-id]")?.getAttribute("data-variant-id"),
		win.LS?.product?.selected_variant_id,
		Array.isArray(win.LS?.variants) ? win.LS?.variants[0]?.id : "",
		Array.isArray(win.LS?.product?.variants) ? win.LS?.product?.variants[0]?.id : "",
	];

	for (const candidate of explicitCandidates) {
		const trimmed = String(candidate ?? "").trim();
		if (trimmed && trimmed !== normalizedProductId) {
			return trimmed;
		}
	}

	const addToCartVal = String(
		doc.querySelector<HTMLInputElement>('input[name="add_to_cart"]')?.value ?? "",
	).trim();
	if (addToCartVal && addToCartVal !== normalizedProductId) {
		return addToCartVal;
	}

	return "";
}
