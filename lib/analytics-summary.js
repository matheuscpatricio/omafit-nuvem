/**
 * Unified product-level analytics aggregation & Nuvemshop product enrichment.
 * Shares the exact 4-block JSON contract with Shopify (omafit):
 * { periodDays, currency, kpis, productHeatmap, topProducts, audienceProfile }
 */

export const FIT_PREFERENCE_IDS = ["tight", "regular", "loose"];

const LETTER_SIZE_ORDER = new Map([
	["XXXS", 10],
	["XXS", 20],
	["PPP", 20],
	["XS", 30],
	["PP", 30],
	["S", 40],
	["P", 40],
	["M", 50],
	["L", 60],
	["G", 60],
	["XL", 70],
	["GG", 70],
	["XXL", 80],
	["XG", 80],
	["XXG", 85],
	["XGG", 85],
	["2XL", 80],
	["2G", 80],
	["3XL", 90],
	["3G", 90],
	["EG", 90],
	["EGG", 95],
	["XXXL", 90],
	["G1", 92],
	["G2", 94],
	["G3", 96],
	["G4", 98],
	["4XL", 100],
	["5XL", 110],
	["U", 120],
	["UN", 120],
	["UNICO", 120],
	["ÚNICO", 120],
	["ONE SIZE", 120],
	["OS", 120],
]);

export function round1(value) {
	if (value == null || !Number.isFinite(Number(value))) return null;
	return Math.round(Number(value) * 10) / 10;
}

export function round2(value) {
	if (value == null || !Number.isFinite(Number(value))) return null;
	return Math.round(Number(value) * 100) / 100;
}

export function normalizeProductId(value) {
	if (value == null) return "";
	const raw = String(value).trim();
	if (!raw) return "";
	const gidMatch = raw.match(/\/Product\/([^/?#]+)$/i);
	if (gidMatch?.[1]) return gidMatch[1].trim();
	return raw;
}

export function normalizeSizeLabel(value) {
	if (value == null) return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	if (/^[a-zA-ZÀ-ÿ0-9\s/-]+$/.test(trimmed)) {
		const upper = trimmed.toUpperCase();
		if (LETTER_SIZE_ORDER.has(upper)) return upper;
	}
	return trimmed;
}

function parseNumericSize(label) {
	const match = String(label).trim().match(/^(\d+(?:[.,]\d+)?)/);
	if (!match) return null;
	const num = Number(match[1].replace(",", "."));
	return Number.isFinite(num) ? num : null;
}

export function compareSizes(a, b) {
	const sa = String(a || "").trim();
	const sb = String(b || "").trim();
	const ua = sa.toUpperCase();
	const ub = sb.toUpperCase();

	const la = LETTER_SIZE_ORDER.get(ua);
	const lb = LETTER_SIZE_ORDER.get(ub);
	const na = la === undefined ? parseNumericSize(sa) : null;
	const nb = lb === undefined ? parseNumericSize(sb) : null;

	const rankGroup = (letterRank, numericVal) => {
		if (letterRank !== undefined) return 0;
		if (numericVal !== null) return 1;
		return 2;
	};

	const ga = rankGroup(la, na);
	const gb = rankGroup(lb, nb);
	if (ga !== gb) return ga - gb;

	if (ga === 0) {
		if (la !== lb) return la - lb;
		return ua.localeCompare(ub);
	}
	if (ga === 1) {
		if (na !== nb) return na - nb;
		return sa.localeCompare(sb);
	}
	return sa.localeCompare(sb);
}

export function sortSizes(sizes) {
	return [...new Set((sizes || []).map((s) => normalizeSizeLabel(s)).filter(Boolean))].sort(
		compareSizes,
	);
}

export function normalizeGender(value) {
	if (value == null || value === "") return null;
	const normalized = String(value).trim().toLowerCase();
	if (["male", "masculino", "m", "man", "homem", "h"].includes(normalized)) return "male";
	if (["female", "feminino", "f", "woman", "mulher", "w"].includes(normalized)) return "female";
	return null;
}

export function normalizeFitPreference(value) {
	if (value == null || value === "") return null;
	if (typeof value === "string") {
		const lower = value.trim().toLowerCase();
		if (["tight", "justo", "justa", "ajustado"].includes(lower)) {
			return { fit: "tight", fitIndex: 0 };
		}
		if (["regular", "na medida", "normal", "padrao", "padrão"].includes(lower)) {
			return { fit: "regular", fitIndex: 1 };
		}
		if (["loose", "largo", "larga", "solto", "solta"].includes(lower)) {
			return { fit: "loose", fitIndex: 2 };
		}
	}
	const num = Number(value);
	if (!Number.isFinite(num)) return null;
	const idx = Math.min(2, Math.max(0, Math.round(num)));
	return { fit: FIT_PREFERENCE_IDS[idx], fitIndex: idx };
}

function parseJsonObject(value) {
	if (value == null) return null;
	if (typeof value === "object" && !Array.isArray(value)) return value;
	const text = String(value).trim();
	if (!text) return null;
	try {
		const parsed = JSON.parse(text);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

export function extractSessionMetrics(session) {
	if (!session || typeof session !== "object") return null;

	let m = parseJsonObject(session.user_measurements);
	if (!m) {
		const nested =
			parseJsonObject(session.payload) ||
			parseJsonObject(session.metadata) ||
			parseJsonObject(session.event_data) ||
			parseJsonObject(session.data) ||
			null;
		if (nested) {
			m =
				parseJsonObject(nested.user_measurements ?? nested.userMeasurements) ||
				nested.measurements ||
				nested;
		}
	}
	if (!m || typeof m !== "object") m = {};

	const gender = normalizeGender(m.gender ?? m.genero ?? session.gender ?? session.genero);
	const rawSize =
		m.recommended_size ??
		m.recommendedSize ??
		m.recommended_size_label ??
		m.size ??
		m.tamanho ??
		m.selected_size ??
		session.recommended_size ??
		session.recommended_size_label ??
		session.selected_size ??
		null;
	const recommendedSize = normalizeSizeLabel(rawSize);

	const fitPref = normalizeFitPreference(
		m.fit_preference_index ??
			m.fitPreference ??
			m.fit_preference ??
			session.fit_preference_index ??
			session.fitPreference ??
			session.fit_preference,
	);

	const rawHeight = Number(m.height ?? session.height ?? NaN);
	const rawWeight = Number(m.weight ?? session.weight ?? NaN);
	const heightCm = Number.isFinite(rawHeight) && rawHeight > 50 && rawHeight < 260 ? rawHeight : null;
	const weightKg = Number.isFinite(rawWeight) && rawWeight > 15 && rawWeight < 350 ? rawWeight : null;

	const productId = normalizeProductId(
		session.product_id ?? session.productId ?? m.product_id ?? m.productId ?? "",
	);
	const productTitle = String(
		session.product_title ??
			session.productTitle ??
			session.product_name ??
			session.productName ??
			m.product_title ??
			m.product_name ??
			"",
	).trim();
	const productHandle = String(
		session.product_handle ??
			session.productHandle ??
			m.product_handle ??
			m.productHandle ??
			"",
	).trim();
	const productImageUrl = String(
		session.product_image_url ??
			session.productImageUrl ??
			session.product_image ??
			m.product_image_url ??
			"",
	).trim();

	return {
		gender,
		recommendedSize,
		fitPref,
		heightCm,
		weightKg,
		productId,
		productTitle,
		productHandle,
		productImageUrl,
	};
}

function average(values) {
	const valid = values.filter((v) => Number.isFinite(v));
	if (valid.length === 0) return null;
	return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

function pickLocalizedText(value, language = "pt") {
	if (!value) return "";
	if (typeof value === "string") return value.trim();
	if (typeof value === "object") {
		const lang = String(language || "pt").toLowerCase().slice(0, 2);
		const candidate = value[lang] || value.pt || value.es || value.en || Object.values(value).find(Boolean);
		return typeof candidate === "string" ? candidate.trim() : "";
	}
	return "";
}

/**
 * Enriches session rows with Nuvemshop product metadata (title, handle, image URL)
 * when missing on the session row. Non-blocking on API errors.
 */
export async function enrichSessionsWithNuvemshopProducts(sessions, { session, nuvemshopApi } = {}) {
	if (!Array.isArray(sessions) || sessions.length === 0) return sessions;
	if (!session?.accessToken || typeof nuvemshopApi !== "function") return sessions;

	const missingIds = [
		...new Set(
			sessions
				.filter(
					(row) =>
						row?.product_id &&
						(!row?.product_title || !row?.product_handle || !row?.product_image_url),
				)
				.map((row) => normalizeProductId(row.product_id))
				.filter((id) => /^\d+$/.test(id)),
		),
	];
	if (missingIds.length === 0) return sessions;

	const storeLanguage = session?.store?.language || "pt";
	const catalogById = new Map();

	const recordProduct = (row) => {
		const id = normalizeProductId(row?.id);
		if (!id) return;
		const title = pickLocalizedText(row?.name, storeLanguage) || null;
		const handle = pickLocalizedText(row?.handle, storeLanguage) || null;
		const imageUrl =
			Array.isArray(row?.images) && row.images[0]
				? String(row.images[0].src || row.images[0].url || "").trim() || null
				: null;
		catalogById.set(id, {
			productTitle: title,
			productHandle: handle,
			productImageUrl: imageUrl,
		});
	};

	if (missingIds.length > 12) {
		try {
			const res = await nuvemshopApi(
				session,
				`/products?per_page=200&page=1&fields=id,handle,name,images`,
				{ method: "GET" },
			);
			if (res.ok) {
				const rows = await res.json().catch(() => []);
				if (Array.isArray(rows)) rows.forEach(recordProduct);
			}
		} catch (_err) {
			// non-blocking
		}
	}

	const stillMissing = missingIds.filter((id) => !catalogById.has(id)).slice(0, 30);
	for (let i = 0; i < stillMissing.length; i += 5) {
		const batch = stillMissing.slice(i, i + 5);
		await Promise.all(
			batch.map(async (id) => {
				try {
					const res = await nuvemshopApi(
						session,
						`/products/${encodeURIComponent(id)}?fields=id,handle,name,images`,
						{ method: "GET" },
					);
					if (!res.ok) return;
					const product = await res.json().catch(() => null);
					if (product && typeof product === "object") recordProduct(product);
				} catch (_err) {
					// non-blocking
				}
			}),
		);
	}

	if (catalogById.size === 0) return sessions;

	return sessions.map((row) => {
		const pid = normalizeProductId(row?.product_id);
		if (!pid) return row;
		const info = catalogById.get(pid);
		if (!info) return row;
		return {
			...row,
			product_title: row.product_title || row.product_name || info.productTitle || null,
			product_name: row.product_name || info.productTitle || null,
			product_handle: row.product_handle || info.productHandle || null,
			product_image_url: row.product_image_url || info.productImageUrl || null,
		};
	});
}

/**
 * Best-effort per-product order attribution for Nuvemshop attributed orders.
 */
export async function loadNuvemshopOrdersByProduct(orderIds, { session, nuvemshopApi } = {}) {
	const counts = {};
	if (!Array.isArray(orderIds) || orderIds.length === 0) return counts;
	if (!session?.accessToken || typeof nuvemshopApi !== "function") return counts;

	const uniqueIds = [...new Set(orderIds.map((id) => String(id || "").trim()).filter((id) => /^\d+$/.test(id)))].slice(
		0,
		30,
	);
	for (let i = 0; i < uniqueIds.length; i += 5) {
		const batch = uniqueIds.slice(i, i + 5);
		await Promise.all(
			batch.map(async (orderId) => {
				try {
					const res = await nuvemshopApi(
						session,
						`/orders/${encodeURIComponent(orderId)}?fields=id,products`,
						{ method: "GET" },
					);
					if (!res.ok) return;
					const order = await res.json().catch(() => null);
					const items = Array.isArray(order?.products) ? order.products : [];
					const seen = new Set();
					for (const item of items) {
						const pid = normalizeProductId(item?.product_id ?? item?.id);
						if (!pid || seen.has(pid)) continue;
						seen.add(pid);
						counts[pid] = (counts[pid] || 0) + 1;
					}
				} catch (_err) {
					// non-blocking
				}
			}),
		);
	}
	return counts;
}

export function buildAnalyticsSummary({
	sessions = [],
	orderMetrics = {},
	ordersByProduct = {},
	periodDays = 30,
	currency = "BRL",
} = {}) {
	const list = Array.isArray(sessions) ? sessions : [];
	const normalizedOrdersByProduct = new Map();
	if (ordersByProduct instanceof Map) {
		for (const [k, v] of ordersByProduct.entries()) {
			const id = normalizeProductId(k);
			if (id) normalizedOrdersByProduct.set(id, Number(v) || 0);
		}
	} else if (ordersByProduct && typeof ordersByProduct === "object") {
		for (const [k, v] of Object.entries(ordersByProduct)) {
			const id = normalizeProductId(k);
			if (id) normalizedOrdersByProduct.set(id, Number(v) || 0);
		}
	}

	const totalSessions = list.length;
	let sessionsWithRecommendation = 0;
	let totalWithProfile = 0;

	const globalSizeCounts = new Map();
	const globalFitCounts = new Map([
		["tight", 0],
		["regular", 0],
		["loose", 0],
	]);
	const genderBuckets = {
		female: { count: 0, heights: [], weights: [] },
		male: { count: 0, heights: [], weights: [] },
	};

	const productMap = new Map();

	for (const session of list) {
		const info = extractSessionMetrics(session);
		if (!info) continue;

		if (info.recommendedSize) {
			sessionsWithRecommendation += 1;
			globalSizeCounts.set(
				info.recommendedSize,
				(globalSizeCounts.get(info.recommendedSize) || 0) + 1,
			);
		}

		const hasProfile =
			info.gender != null ||
			info.heightCm != null ||
			info.weightKg != null ||
			info.fitPref != null;
		if (hasProfile) totalWithProfile += 1;

		if (info.gender && genderBuckets[info.gender]) {
			genderBuckets[info.gender].count += 1;
			if (info.heightCm != null) genderBuckets[info.gender].heights.push(info.heightCm);
			if (info.weightKg != null) genderBuckets[info.gender].weights.push(info.weightKg);
		}

		if (info.fitPref) {
			globalFitCounts.set(
				info.fitPref.fit,
				(globalFitCounts.get(info.fitPref.fit) || 0) + 1,
			);
		}

		const productKey =
			info.productId ||
			(info.productHandle ? `handle:${info.productHandle.toLowerCase()}` : "") ||
			(info.productTitle ? `title:${info.productTitle.toLowerCase()}` : "") ||
			"unidentified";

		if (!productMap.has(productKey)) {
			productMap.set(productKey, {
				productId: info.productId || productKey,
				productTitle:
					info.productTitle ||
					info.productHandle ||
					(info.productId ? `Produto #${info.productId}` : "Produto não identificado"),
				productHandle: info.productHandle || null,
				productImageUrl: info.productImageUrl || null,
				totalSessions: 0,
				totalRecommendations: 0,
				sizeCounts: new Map(),
				fitCounts: new Map(),
			});
		}

		const prod = productMap.get(productKey);
		prod.totalSessions += 1;
		if (
			info.productTitle &&
			(!prod.productTitle ||
				prod.productTitle.startsWith("Produto #") ||
				prod.productTitle === prod.productHandle)
		) {
			prod.productTitle = info.productTitle;
		}
		if (info.productHandle && !prod.productHandle) {
			prod.productHandle = info.productHandle;
		}
		if (info.productImageUrl && !prod.productImageUrl) {
			prod.productImageUrl = info.productImageUrl;
		}

		if (info.recommendedSize) {
			prod.totalRecommendations += 1;
			prod.sizeCounts.set(
				info.recommendedSize,
				(prod.sizeCounts.get(info.recommendedSize) || 0) + 1,
			);
		}
		if (info.fitPref) {
			prod.fitCounts.set(
				info.fitPref.fit,
				(prod.fitCounts.get(info.fitPref.fit) || 0) + 1,
			);
		}
	}

	const sortedSizes = sortSizes([...globalSizeCounts.keys()]);
	const sortedProducts = [...productMap.values()].sort(
		(a, b) =>
			b.totalSessions - a.totalSessions ||
			b.totalRecommendations - a.totalRecommendations ||
			a.productTitle.localeCompare(b.productTitle),
	);

	let maxCellCount = 0;
	const heatmapProducts = [];
	const topProducts = [];

	for (const prod of sortedProducts) {
		const cells = {};
		let topSize = null;
		let topSizeCount = 0;

		for (const size of sortedSizes) {
			const count = prod.sizeCounts.get(size) || 0;
			if (count > 0) {
				if (count > maxCellCount) maxCellCount = count;
				const percent =
					prod.totalRecommendations > 0
						? round1((count / prod.totalRecommendations) * 100)
						: 0;
				cells[size] = { count, percent };
				if (count > topSizeCount) {
					topSizeCount = count;
					topSize = size;
				}
			}
		}

		let preferredFit = null;
		let preferredFitIndex = null;
		let topFitCount = 0;
		for (const fit of FIT_PREFERENCE_IDS) {
			const c = prod.fitCounts.get(fit) || 0;
			if (c > topFitCount) {
				topFitCount = c;
				preferredFit = fit;
				preferredFitIndex = FIT_PREFERENCE_IDS.indexOf(fit);
			}
		}

		const orders = normalizedOrdersByProduct.get(normalizeProductId(prod.productId)) ?? null;
		const conversionPercent =
			orders != null && prod.totalSessions > 0
				? round1((orders / prod.totalSessions) * 100)
				: null;

		heatmapProducts.push({
			productId: prod.productId,
			productTitle: prod.productTitle,
			productHandle: prod.productHandle,
			productImageUrl: prod.productImageUrl,
			totalSessions: prod.totalSessions,
			totalRecommendations: prod.totalRecommendations,
			topSize,
			cells,
		});

		topProducts.push({
			productId: prod.productId,
			productTitle: prod.productTitle,
			productHandle: prod.productHandle,
			productImageUrl: prod.productImageUrl,
			sessions: prod.totalSessions,
			recommendations: prod.totalRecommendations,
			topSize,
			topSizePercent:
				topSize && prod.totalRecommendations > 0
					? round1((topSizeCount / prod.totalRecommendations) * 100)
					: null,
			preferredFit,
			preferredFitIndex,
			orders,
			conversionPercent,
		});
	}

	const omafitOrders = Number(orderMetrics?.omafitOrdersAfter ?? 0) || 0;
	const omafitRevenue = round2(Number(orderMetrics?.omafitRevenueAfter ?? 0) || 0) ?? 0;
	const totalOrders =
		orderMetrics?.ordersAfter != null ? Number(orderMetrics.ordersAfter) || 0 : null;
	const returnsCount =
		orderMetrics?.returnsAfter != null ? Number(orderMetrics.returnsAfter) || 0 : null;
	const returnsBeforeCount =
		orderMetrics?.returnsBefore != null ? Number(orderMetrics.returnsBefore) || 0 : null;
	const ordersBefore =
		orderMetrics?.ordersBefore != null ? Number(orderMetrics.ordersBefore) || 0 : null;

	const returnsRatePercent =
		totalOrders != null && totalOrders > 0 && returnsCount != null
			? round1((returnsCount / totalOrders) * 100)
			: null;
	const returnsBeforeRatePercent =
		ordersBefore != null && ordersBefore > 0 && returnsBeforeCount != null
			? round1((returnsBeforeCount / ordersBefore) * 100)
			: null;
	const returnsDeltaPercent =
		returnsRatePercent != null && returnsBeforeRatePercent != null
			? round1(returnsRatePercent - returnsBeforeRatePercent)
			: null;

	const kpis = {
		totalSessions,
		sessionsWithRecommendation,
		recommendationRatePercent:
			totalSessions > 0 ? round1((sessionsWithRecommendation / totalSessions) * 100) : null,
		omafitOrders,
		omafitConversionPercent:
			totalSessions > 0 ? round1((omafitOrders / totalSessions) * 100) : null,
		omafitRevenue,
		totalOrders,
		returnsCount,
		returnsRatePercent,
		returnsBeforeCount,
		returnsBeforeRatePercent,
		returnsDeltaPercent,
		installDate: orderMetrics?.installDate || null,
	};

	const sizeDistribution = sortedSizes.map((size) => {
		const count = globalSizeCounts.get(size) || 0;
		return {
			size,
			count,
			percent:
				sessionsWithRecommendation > 0
					? round1((count / sessionsWithRecommendation) * 100)
					: 0,
		};
	});

	const totalFitVotes =
		(globalFitCounts.get("tight") || 0) +
		(globalFitCounts.get("regular") || 0) +
		(globalFitCounts.get("loose") || 0);

	const fitPreferenceDistribution = FIT_PREFERENCE_IDS.map((fit, fitIndex) => {
		const count = globalFitCounts.get(fit) || 0;
		return {
			fit,
			fitIndex,
			count,
			percent: totalFitVotes > 0 ? round1((count / totalFitVotes) * 100) : 0,
		};
	});

	const totalGenderCount = genderBuckets.female.count + genderBuckets.male.count;
	const byGender = {
		female: {
			count: genderBuckets.female.count,
			percent:
				totalGenderCount > 0 ? round1((genderBuckets.female.count / totalGenderCount) * 100) : 0,
			avgHeightCm: round1(average(genderBuckets.female.heights)),
			avgWeightKg: round1(average(genderBuckets.female.weights)),
		},
		male: {
			count: genderBuckets.male.count,
			percent:
				totalGenderCount > 0 ? round1((genderBuckets.male.count / totalGenderCount) * 100) : 0,
			avgHeightCm: round1(average(genderBuckets.male.heights)),
			avgWeightKg: round1(average(genderBuckets.male.weights)),
		},
	};

	return {
		periodDays: Math.max(1, Math.min(365, Number(periodDays) || 30)),
		currency: String(currency || "BRL").toUpperCase(),
		kpis,
		productHeatmap: {
			sizes: sortedSizes,
			maxCount: maxCellCount,
			totalRecommendations: sessionsWithRecommendation,
			products: heatmapProducts,
		},
		topProducts,
		audienceProfile: {
			totalWithProfile,
			sizeDistribution,
			fitPreferenceDistribution,
			byGender,
		},
	};
}
