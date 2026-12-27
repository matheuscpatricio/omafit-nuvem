import {
	expandProductCategoryTokens,
	tokensFromCategoryEntry,
} from "./category-exclusion.js";

export function toLocalizedValue(value, language = "pt") {
	if (value == null) return "";
	if (typeof value === "string") return value;
	if (typeof value !== "object") return String(value);
	return (
		value[language] ||
		value.pt ||
		value["pt-BR"] ||
		value.es ||
		value.en ||
		Object.values(value).find(Boolean) ||
		""
	);
}

function normalizeHandleCandidate(value) {
	const raw = String(value || "")
		.trim()
		.split(/[?#]/)[0]
		.replace(/^\/+|\/+$/g, "");
	if (!raw) return "";
	try {
		return decodeURIComponent(raw).trim().toLowerCase();
	} catch {
		return raw.trim().toLowerCase();
	}
}

function allLocalizedHandles(value) {
	if (value == null) return [];
	if (typeof value === "string" || typeof value === "number") {
		const normalized = normalizeHandleCandidate(value);
		return normalized ? [normalized] : [];
	}
	if (typeof value !== "object") return [];
	const out = new Set();
	for (const candidate of Object.values(value)) {
		if (typeof candidate !== "string" && typeof candidate !== "number")
			continue;
		const normalized = normalizeHandleCandidate(candidate);
		if (normalized) out.add(normalized);
	}
	return Array.from(out);
}

function mapCategoryRow(row, storeLanguage) {
	return {
		id: row.id,
		handle: toLocalizedValue(row.handle, storeLanguage) || String(row.id),
		title: toLocalizedValue(row.name, storeLanguage) || String(row.id),
		name: toLocalizedValue(row.name, storeLanguage) || "",
		parent: row.parent ?? null,
		subcategories: Array.isArray(row.subcategories) ? row.subcategories : [],
	};
}

function extractInlineCategories(row, storeLanguage) {
	if (!row || typeof row !== "object" || !Array.isArray(row.categories))
		return [];
	const categories = [];
	for (const entry of row.categories) {
		if (entry && typeof entry === "object" && entry.id != null) {
			categories.push(mapCategoryRow(entry, storeLanguage));
		}
	}
	return categories;
}

export async function loadAllStoreCategories(
	session,
	nuvemshopApi,
	{ maxPages = 10 } = {},
) {
	const storeLanguage = session?.store?.language || "pt";
	const byId = new Map();

	for (let page = 1; page <= maxPages; page += 1) {
		const response = await nuvemshopApi(
			session,
			`/categories?fields=id,name,handle,parent,subcategories&per_page=200&page=${page}`,
			{ method: "GET" },
		);
		if (!response.ok) break;
		const rows = await response.json().catch(() => []);
		if (!Array.isArray(rows) || rows.length === 0) break;

		for (const row of rows) {
			byId.set(String(row.id), mapCategoryRow(row, storeLanguage));
		}
		if (rows.length < 200) break;
	}

	return byId;
}

function resolveCollectionsFromCategoryIds(categoryIds, categoryById) {
	if (!Array.isArray(categoryIds) || categoryIds.length === 0) return [];
	return categoryIds
		.map((categoryId) => categoryById.get(String(categoryId)))
		.filter(Boolean);
}

function extractCategoryIds(row) {
	if (!row || typeof row !== "object") return [];
	if (Array.isArray(row.categories)) {
		return row.categories
			.map((entry) => {
				if (entry == null) return "";
				if (typeof entry === "number" || typeof entry === "string")
					return String(entry);
				if (typeof entry === "object" && entry.id != null)
					return String(entry.id);
				return "";
			})
			.filter(Boolean);
	}
	if (Array.isArray(row.category_ids)) {
		return row.category_ids
			.map((categoryId) => String(categoryId))
			.filter(Boolean);
	}
	return [];
}

function buildCategoryRefsFromRow(
	row,
	loadedCategories,
	categoryById,
	storeLanguage,
) {
	const inlineCategories = extractInlineCategories(row, storeLanguage);
	const inlineTokens = Array.isArray(row?.categories)
		? row.categories.flatMap((entry) => tokensFromCategoryEntry(entry))
		: [];
	const rowIds = extractCategoryIds(row);
	const categoryIds = Array.from(
		new Set([...(loadedCategories?.ids || []), ...rowIds]),
	);
	const mergedTree = [
		...categoryById.values(),
		...inlineCategories,
		...(loadedCategories?.categories || []),
	];
	const collections = resolveCollectionsFromCategoryIds(
		categoryIds,
		categoryById,
	);
	const categoryHandles = Array.from(
		new Set([
			...(loadedCategories?.handles || []),
			...inlineCategories.map((category) => category.handle).filter(Boolean),
			...collections.map((category) => category.handle).filter(Boolean),
		]),
	);
	const categoryTokens = expandProductCategoryTokens(
		[
			...categoryIds,
			...categoryHandles,
			...inlineTokens,
			...(loadedCategories?.tokens || []),
		],
		mergedTree,
	);
	return {
		category_ids: categoryIds,
		category_handles: categoryHandles,
		category_tokens: categoryTokens,
		collections,
	};
}

export async function loadProductCategoriesFromApi(
	session,
	nuvemshopApi,
	productId,
) {
	const storeLanguage = session?.store?.language || "pt";
	const normalizedProductId = String(productId || "").trim();
	if (!normalizedProductId) {
		return { ids: [], handles: [], tokens: [], categories: [] };
	}

	const response = await nuvemshopApi(
		session,
		`/products/${normalizedProductId}/categories`,
		{
			method: "GET",
		},
	);
	if (!response.ok) {
		return { ids: [], handles: [], tokens: [], categories: [] };
	}

	const rows = await response.json().catch(() => []);
	if (!Array.isArray(rows)) {
		return { ids: [], handles: [], tokens: [], categories: [] };
	}

	const ids = [];
	const handles = [];
	const tokens = new Set();
	const categories = [];
	for (const row of rows) {
		const mapped = mapCategoryRow(row, storeLanguage);
		categories.push(mapped);
		if (row?.id != null) {
			const id = String(row.id);
			ids.push(id);
			tokens.add(id);
		}
		if (mapped.handle) {
			handles.push(mapped.handle);
			tokens.add(mapped.handle);
		}
		if (mapped.name) tokens.add(mapped.name);
		for (const token of tokensFromCategoryEntry(row)) {
			tokens.add(token);
		}
		if (mapped.parent != null && mapped.parent !== 0 && mapped.parent !== "0") {
			tokens.add(String(mapped.parent));
		}
	}

	return {
		ids,
		handles,
		tokens: Array.from(tokens),
		categories,
	};
}

export async function listStoreProducts(
	session,
	nuvemshopApi,
	{ maxPages = 4 } = {},
) {
	const storeLanguage = session?.store?.language || "pt";
	const products = [];
	const categoryById = await loadAllStoreCategories(session, nuvemshopApi);

	for (let page = 1; page <= maxPages; page += 1) {
		const response = await nuvemshopApi(
			session,
			`/products?published=true&per_page=200&page=${page}&fields=id,handle,name,images,published,categories`,
			{ method: "GET" },
		);
		if (!response.ok) break;
		const rows = await response.json().catch(() => []);
		if (!Array.isArray(rows) || rows.length === 0) break;

		for (const row of rows) {
			const handle = toLocalizedValue(row.handle, storeLanguage);
			const title =
				toLocalizedValue(row.name, storeLanguage) || handle || String(row.id);
			let categoryIds = extractCategoryIds(row);
			let categoryHandles = [];
			if (categoryIds.length === 0 && row.id) {
				const loaded = await loadProductCategoriesFromApi(
					session,
					nuvemshopApi,
					row.id,
				);
				categoryIds = loaded.ids;
				categoryHandles = loaded.handles;
			} else {
				categoryHandles = resolveCollectionsFromCategoryIds(
					categoryIds,
					categoryById,
				)
					.map((category) => category.handle)
					.filter(Boolean);
			}
			const collections = resolveCollectionsFromCategoryIds(
				categoryIds,
				categoryById,
			);
			const images = Array.isArray(row.images)
				? row.images.map((img) => img.src || img.url || "").filter(Boolean)
				: [];
			products.push({
				id: String(row.id),
				handle,
				title,
				collections,
				category_ids: categoryIds,
				category_handles: categoryHandles,
				images,
				published: row.published !== false,
			});
		}
		if (rows.length < 200) break;
	}

	return products;
}

export async function getProductCategoryRefsById(
	session,
	nuvemshopApi,
	productId,
) {
	const normalizedProductId = String(productId || "").trim();
	if (!normalizedProductId || !/^\d+$/.test(normalizedProductId)) {
		return { category_ids: [], category_handles: [], category_tokens: [] };
	}
	const storeLanguage = session?.store?.language || "pt";
	const [productResponse, loadedCategories, categoryById] = await Promise.all([
		nuvemshopApi(
			session,
			`/products/${normalizedProductId}?fields=id,handle,categories`,
			{ method: "GET" },
		).catch(() => null),
		loadProductCategoriesFromApi(
			session,
			nuvemshopApi,
			normalizedProductId,
		).catch(() => ({
			ids: [],
			handles: [],
			tokens: [],
			categories: [],
		})),
		loadAllStoreCategories(session, nuvemshopApi).catch(() => new Map()),
	]);

	const row = productResponse?.ok
		? await productResponse.json().catch(() => null)
		: null;
	if (
		!row &&
		loadedCategories.ids.length === 0 &&
		loadedCategories.tokens.length === 0
	) {
		return { category_ids: [], category_handles: [], category_tokens: [] };
	}

	const refs = buildCategoryRefsFromRow(
		row,
		loadedCategories,
		categoryById,
		storeLanguage,
	);
	return {
		category_ids: refs.category_ids,
		category_handles: refs.category_handles,
		category_tokens: refs.category_tokens,
	};
}

export async function getProductCategoryRefsByHandle(
	session,
	nuvemshopApi,
	handle,
) {
	const product = await getProductByHandle(session, nuvemshopApi, handle);
	if (!product) {
		return { category_ids: [], category_handles: [], category_tokens: [] };
	}
	return {
		category_ids: product.category_ids || [],
		category_handles: product.category_handles || [],
		category_tokens: product.category_tokens || [],
	};
}

export async function getProductCategoryIdsByHandle(
	session,
	nuvemshopApi,
	handle,
) {
	const refs = await getProductCategoryRefsByHandle(
		session,
		nuvemshopApi,
		handle,
	);
	return refs.category_ids;
}

export async function getProductByHandle(session, nuvemshopApi, handle) {
	const storeLanguage = session?.store?.language || "pt";
	const normalized = normalizeHandleCandidate(handle);
	if (!normalized) return null;

	const categoryById = await loadAllStoreCategories(
		session,
		nuvemshopApi,
	).catch(() => new Map());

	for (let page = 1; page <= 6; page += 1) {
		const response = await nuvemshopApi(
			session,
			`/products?published=true&per_page=200&page=${page}&fields=id,handle,name,images,published,variants,categories,brand`,
			{ method: "GET" },
		);
		if (!response.ok) break;
		const rows = await response.json().catch(() => []);
		if (!Array.isArray(rows) || rows.length === 0) break;

		for (const row of rows) {
			const candidateHandles = allLocalizedHandles(row.handle);
			if (!candidateHandles.includes(normalized)) continue;
			const productHandle =
				normalizeHandleCandidate(toLocalizedValue(row.handle, storeLanguage)) ||
				normalized;

			const loadedCategories = await loadProductCategoriesFromApi(
				session,
				nuvemshopApi,
				row.id,
			).catch(() => ({ ids: [], handles: [], tokens: [], categories: [] }));
			const refs = buildCategoryRefsFromRow(
				row,
				loadedCategories,
				categoryById,
				storeLanguage,
			);
			const categoryIds = refs.category_ids;
			const categoryHandles = refs.category_handles;
			const categoryTokens = refs.category_tokens;
			const collection_handles = categoryHandles;

			const variants = Array.isArray(row.variants) ? row.variants : [];
			const sizes = new Set();
			const colors = new Set();
			for (const variant of variants) {
				const values = Array.isArray(variant.values)
					? variant.values.map((v) => toLocalizedValue(v, storeLanguage))
					: [];
				for (const value of values) {
					if (!value) continue;
					if (/^\d+$/.test(value) || /^[a-z]{1,3}$/i.test(value)) {
						sizes.add(value);
					} else {
						colors.add(value);
					}
				}
			}

			const images = Array.isArray(row.images)
				? row.images.map((img) => img.src || img.url || "").filter(Boolean)
				: [];

			const storeUrl = session?.store?.url || "";
			return {
				id: String(row.id),
				handle: productHandle,
				title: toLocalizedValue(row.name, storeLanguage),
				product_type: toLocalizedValue(row.brand, storeLanguage) || "",
				url: storeUrl
					? `https://${storeUrl.replace(/^https?:\/\//, "")}/produtos/${productHandle}/`
					: "#",
				images,
				collection_handles,
				category_ids: categoryIds,
				category_handles: categoryHandles,
				category_tokens: categoryTokens,
				catalog: {
					sizes: Array.from(sizes),
					colors: Array.from(colors),
					variants: variants.map((v) => ({
						id: v.id,
						stock: v.stock,
						values: Array.isArray(v.values)
							? v.values.map((val) => toLocalizedValue(val, storeLanguage))
							: [],
					})),
				},
			};
		}
		if (rows.length < 200) break;
	}
	return null;
}
