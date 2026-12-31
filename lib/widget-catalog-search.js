import { getProductByHandle, listStoreProducts } from "./nuvemshop-products.js";

export const VALID_STYLE_INTENTS = new Set(["more_formal", "more_casual", "other_style"]);

const NON_GARMENT_HINTS =
	/\b(?:sapatos?|cal[cç]ados?|t[eê]nis|tenis|trainer|trainers|sneaker|sneakers|footwear|sand[aá]lias?|chinelos?|slides?|(?:ankle\s+)?boots?|heels?|stiletto|loafers?|oxfords?|moccasins?|clogs?|pumps|zapatos?|zapatillas?|botas?|chanclas?|calzado|[oó]culos(?:\s+de\s+sol)?|gafas?(?:\s+de\s+sol)?|sunglass(?:es)?|eyewear|rel[oó]gios?|relojes?|smartwatch|watches?|carteira|cinto|cintur[oó]n|belts?|bols[ao]s?|handbag|clutch|mochila|backpack|rucksack|chap[eé]u|chapeu|bon[eé]|gorros?|toucas?|beanie|bucket\s+hat|baseball\s+cap|cachecol|pa[nñ]uelo|(?:len[cç]o|scarf)(?:\s+de\s+pesco[cç]o)?|jewelry|jewellery|jo[ií]as|bijuteria|colar(?:es)?|necklaces?|pulseiras?|bracelets?|brincos?|earrings?|an[eé]is|anillos?|headbands?|hair\s+clips?|necessaire|perfume|fragr[aâ]ncia|cosm[eé]tico|vela|caneca|gift\s*card|vale[\s-]?presente|meias?|socks?|cuecas?|calcinhas?|lingerie|suti[aã])\b/i;

const ONE_PIECE_HINTS =
	/\b(?:vestidos?|dress(?:es)?|macac[aã]o|macacoes|macaquinhos?|jumpsuits?|rompers?|jardineiras?|salopetes?|overalls?|conjuntos?\s+(?:completo|feminino|masculino))\b/i;

const OUTERWEAR_HINTS =
	/\b(?:blazers?|casacos?|jaquetas?|jackets?|coats?|sobretudos?|overcoats?|trench(?:\s+coat)?|parkas?|cardig[aã]s?|cardigans?|coletes?|vests?|puffers?|bombers?|palet[oó]s?|boleros?|kimonos?|shackets?|corta[\s-]?ventos?|windbreakers?|ternos?|smokings?)\b/i;

const BOTTOM_HINTS =
	/\b(?:cal[cç]as?|calcas?|pants|trousers?|jeans|denim|saias?|skirts?|faldas?|bermudas?|shorts?|leggings?|pantacourts?|pantalonas?|chinos?|joggers?|cargo\s+(?:pants?|cal[cç]a)|alfaiataria\s+reta|wide\s+leg|skinny|reta\s+social)\b/i;

const TOP_HINTS =
	/\b(?:camisas?|camisetas?|t-?shirts?|tees?|blusas?|polos?|regatas?|tank\s*tops?|croppeds?|su[eé]ter(?:es)?|sueter(?:es)?|sweaters?|tric[oô]s?|tricos?|knits?|moleto(?:m|ns)|hoodies?|bodys?|bodysuits?|tops?|shirts?|bata|pullover|gola\s+alta|turtleneck)\b/i;

const FEMALE_ONLY_HINTS =
	/\b(?:saias?|skirts?|faldas?|vestidos?|dress(?:es)?|maxi\s+dress|midi\s+skirt|blusa\s+feminina|legging\s+feminin[ao]|cropped|macaquinho|feminino|feminina|women|womens|woman|mulher|mulheres|mujer|mujeres|ladies)\b/i;

const MALE_ONLY_HINTS =
	/\b(?:gravatas?|tie\b|terno\s+masculino|smoking|suspens[oó]rio|cueca|boxer\s+masculino|masculino|masculina|mens\b|men\b|homem|homens|hombre|hombres)\b/i;

const UNISEX_HINTS = /\b(?:unisex|unissex|neutro|neutral|gender[\s-]?neutral)\b/i;

const FORMAL_STRONG_HINTS =
	/\b(?:alfaiataria|alfaiatad[oa]s?|blazers?|camisa\s+social|cal[cç]a\s+social|social|ternos?|palet[oó]s?|smokings?|sobretudos?|overcoats?|trench|tailored|dress\s+shirt|dress\s+pants|trousers?|suit|formal|gala|black\s+tie|executivo|seda|cetim|linho(?:\s+fino)?|tric[oô]\s+fino|vestido\s+(?:social|midi|longo|festa)|oxford|elegante|paet[eê]|lurex|estruturad[oa])\b/i;

const HEAVY_CASUAL_HINTS =
	/\b(?:moleto(?:m|ns)|hoodies?|regatas?|tank\s*tops?|bermudas?|shorts?|camiseta\s+b[aá]sica|t-?shirt\s+b[aá]sica|b[aá]sica|basica|joggers?|cargo|pijamas?|praia|beach|surf|skate|esportiv[oa]s?|academia|dry[\s-]?fit|streetwear|oversized\s+street)\b/i;

const CASUAL_HINTS =
	/\b(?:jeans|denim|camisetas?|t-?shirts?|tees?|malha|jaqueta\s+(?:casual|jeans|bomber)|bombers?|polos?|sarja|algod[aã]o|oversized|relaxed|casual|dia\s+a\s+dia|descontra[ií]d[oa]|corta[\s-]?vento|puffer|street|b[aá]sic[oa]|basico)\b/i;

const COLOR_FAMILIES = [
	{ id: "dark", re: /\b(preto|preta|black|navy|azul[\s-]?marinho|grafite|chumbo|charcoal|escuro|dark)\b/i },
	{ id: "light", re: /\b(branco|branca|white|off[\s-]?white|bege|beige|creme|cream|cru|marfim|ivory|claro|light)\b/i },
	{ id: "earth", re: /\b(marrom|brown|caramelo|camel|terracota|caqui|khaki|areia|sand|oliva|olive|musgo|verde[\s-]?militar)\b/i },
	{ id: "color", re: /\b(vermelh[oa]|red|bordo|bord[oô]|vinho|burgundy|azul|blue|verde|green|rosa|pink|amarel[oa]|yellow|roxo|lil[aá]s|laranja|orange)\b/i },
	{ id: "grey", re: /\b(cinza|gray|grey|mescla|prata)\b/i },
];

const SUBTYPE_EXTRACTORS = [
	{ id: "blazer", re: /\b(blazer|palet[oó]|terno)\b/i },
	{ id: "jacket", re: /\b(jaqueta|jacket|bomber|puffer|corta[\s-]?vento)\b/i },
	{ id: "coat", re: /\b(casaco|sobretudo|coat|trench|parka|cardig[aã]|cardigan|colete)\b/i },
	{ id: "jeans", re: /\b(jeans|denim)\b/i },
	{ id: "trouser", re: /\b(alfaiataria|social|chino|pantalona|pantacourt|trouser)\b/i },
	{ id: "pants", re: /\b(cal[cç]a|pants|jogger|legging)\b/i },
	{ id: "skirt", re: /\b(saia|skirt|falda)\b/i },
	{ id: "shorts", re: /\b(bermuda|short|shorts)\b/i },
	{ id: "shirt", re: /\b(camisa|shirt)\b/i },
	{ id: "tee", re: /\b(camiseta|t-?shirt|tee|regata|blusa|cropped)\b/i },
	{ id: "knit", re: /\b(su[eé]ter|sweater|tric[oô]|knit|moletom|hoodie|polo)\b/i },
	{ id: "dress", re: /\b(vestido|dress|macac[aã]o|jumpsuit)\b/i },
];

function buildProductBlob(product) {
	if (!product) return "";
	if (typeof product === "string") return product.toLowerCase();
	const collections = Array.isArray(product.collections)
		? product.collections.map((c) => `${c?.title || ""} ${c?.handle || ""}`).join(" ")
		: "";
	const tags = Array.isArray(product.tags) ? product.tags.map((t) => String(t || "")).join(" ") : "";
	return [product.title, product.product_type, product.productType, tags, collections, product.handle]
		.filter(Boolean)
		.join(" ")
		.toLowerCase();
}

export function normalizeStyleIntent(rawIntent, userMessage = "") {
	const raw = String(rawIntent || "").trim().toLowerCase();
	if (VALID_STYLE_INTENTS.has(raw)) return raw;
	if (raw === "formal") return "more_formal";
	if (raw === "casual") return "more_casual";
	if (raw === "other" || raw === "different") return "other_style";

	const msg = String(userMessage || "").trim();
	if (!msg) return null;
	if (
		/\b(mais\s+formal|more\s+formal|m[aá]s\s+formal|ocasi[aã]o\s+especial|look\s+formal|algo\s+formal|alfaiataria|elegante|gala|social)\b/i.test(
			msg,
		)
	) {
		return "more_formal";
	}
	if (
		/\b(mais\s+casual|more\s+casual|m[aá]s\s+casual|dia\s+a\s+dia|everyday|look\s+casual|algo\s+casual|descontra[ií]d[oa]|confort[aá]vel)\b/i.test(
			msg,
		)
	) {
		return "more_casual";
	}
	if (
		/\b(outro\s+estilo|other\s+style|otro\s+estilo|outra\s+op[cç][aã]o|otra\s+opci[oó]n|something\s+else|outras?\s+op[cç][oõ]es|diferente|n[aã]o\s+gostei|nao\s+gostei|didn'?t\s+like)\b/i.test(
			msg,
		)
	) {
		return "other_style";
	}
	return null;
}

export function classifyGarmentSlot(input, collectionTypeFallback = "") {
	const blob = buildProductBlob(input);
	if (blob) {
		if (NON_GARMENT_HINTS.test(blob)) return "non-garment";
		if (ONE_PIECE_HINTS.test(blob)) return "one-piece";
		if (OUTERWEAR_HINTS.test(blob)) return "outerwear";
		if (BOTTOM_HINTS.test(blob)) return "bottom";
		if (TOP_HINTS.test(blob)) return "top";
	}
	const fb = String(collectionTypeFallback || "").trim().toLowerCase();
	if (fb === "lower" || fb === "bottom" || fb === "bottoms") return "bottom";
	if (fb === "full" || fb === "one-piece" || fb === "one_piece" || fb === "one-pieces") {
		return "one-piece";
	}
	if (fb === "outerwear") return "outerwear";
	if (fb === "upper" || fb === "top" || fb === "tops") return "top";
	return "unknown";
}

function normalizeAnchorTags(value) {
	if (Array.isArray(value)) return value.map((tag) => String(tag || "")).filter(Boolean);
	if (typeof value === "string") return value.split(",").map((tag) => tag.trim()).filter(Boolean);
	return [];
}

export function classifyAnchorGarmentSlot(anchor, collectionTypeFallback = "") {
	const a = anchor || {};
	const signals = [
		{ title: a.title },
		{ product_type: a.product_type, productType: a.productType },
		{ handle: a.handle },
		{ tags: normalizeAnchorTags(a.tags) },
	];
	if (Array.isArray(a.collections)) signals.push({ collections: a.collections });
	for (const signal of signals) {
		const slot = classifyGarmentSlot(signal);
		if (slot !== "unknown") return slot;
	}
	return classifyGarmentSlot(null, collectionTypeFallback);
}

const STYLIST_FINAL_CARD_COUNT = 3;

function orderStylistCandidatesBySlot(scored, cap) {
	const known = scored.filter((row) => row.slot !== "unknown");
	const unknown = scored.filter((row) => row.slot === "unknown");
	const groups = new Map();
	for (const row of known) {
		if (!groups.has(row.slot)) groups.set(row.slot, []);
		groups.get(row.slot).push(row);
	}

	const ordered = [];
	for (let round = 0; ordered.length < known.length; round++) {
		for (const group of groups.values()) {
			if (round < group.length) ordered.push(group[round]);
		}
	}

	// Unknown candidates only fill gaps, remaining available when nothing is classified.
	const fill =
		known.length === 0
			? unknown
			: unknown.slice(0, Math.max(0, STYLIST_FINAL_CARD_COUNT - known.length));
	return [...ordered, ...fill].slice(0, cap);
}

export function getComplementarySlots(anchorSlot) {
	switch (anchorSlot) {
		case "top":
			return ["bottom", "outerwear"];
		case "bottom":
			return ["top", "outerwear"];
		case "outerwear":
			return ["top", "bottom", "one-piece"];
		case "one-piece":
			return ["outerwear"];
		default:
			return ["top", "bottom", "outerwear"];
	}
}

const BUTTON_UP_SHIRT_HINTS = /\b(?:camisas?|button[\s-]?down|button[\s-]?up)\b/i;
const CASUAL_SHIRT_MODIFIERS = /\b(?:jeans|denim|flanela|flannel|xadrez|plaid|estampad[ao]|praia|beach|resort|oversized|casual|polo|manga\s+curta|short\s+sleeve)\b/i;

export function classifyFormality(product) {
	const blob = buildProductBlob(product);
	if (!blob) return "neutral";
	const isButtonUpShirt = BUTTON_UP_SHIRT_HINTS.test(blob) && !CASUAL_SHIRT_MODIFIERS.test(blob);
	const isFormal = FORMAL_STRONG_HINTS.test(blob) || isButtonUpShirt;
	const isHeavyCasual = HEAVY_CASUAL_HINTS.test(blob);
	const isCasual = CASUAL_HINTS.test(blob);
	if (isFormal && !isHeavyCasual) return "formal";
	if (isHeavyCasual && !isFormal) return "heavy_casual";
	if (isCasual && !isFormal) return "casual";
	return "neutral";
}

function detectGenderCompatible(product, targetGender) {
	const g = String(targetGender || "").trim().toLowerCase();
	if (!g || g === "unisex" || g === "both") return true;
	const blob = buildProductBlob(product);
	if (!blob || UNISEX_HINTS.test(blob)) return true;
	const hasFemale = FEMALE_ONLY_HINTS.test(blob);
	const hasMale = MALE_ONLY_HINTS.test(blob);
	if (hasFemale && hasMale) return true;
	if (g === "male") return !hasFemale;
	if (g === "female") return !hasMale;
	return true;
}

function detectColorFamily(text) {
	const s = String(text || "");
	for (const cf of COLOR_FAMILIES) {
		if (cf.re.test(s)) return cf.id;
	}
	return "neutral";
}

function detectSubtype(text) {
	const s = String(text || "");
	for (const st of SUBTYPE_EXTRACTORS) {
		if (st.re.test(s)) return st.id;
	}
	return "other";
}

function parseCsvList(raw) {
	if (Array.isArray(raw)) {
		return raw.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
	}
	return String(raw || "")
		.split(/[,;|]/)
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean);
}

function tokenize(text) {
	return String(text || "")
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length > 2);
}

export function rankNuvemCatalogCandidates(products, params = {}, { storeUrl = "", currency = "BRL" } = {}) {
	const rawList = Array.isArray(products) ? products : [];
	const excludeHandle = String(params.exclude_handle || "").trim().toLowerCase();
	const excludedHandles = new Set(parseCsvList(params.exclude_handles));
	if (excludeHandle) excludedHandles.add(excludeHandle);

	const productName = String(params.product_name || "").trim();
	const collectionType = String(params.collection_type || "upper").trim().toLowerCase();
	const userMessage = String(params.user_message || "").trim();
	const targetGender = String(
		params.effective_search_gender || params.shopper_gender || "",
	)
		.trim()
		.toLowerCase();

	const anchorProduct = excludeHandle
		? rawList.find((p) => p && String(p.handle || "").trim().toLowerCase() === excludeHandle)
		: null;
	const anchorSlot = classifyAnchorGarmentSlot(
		{
			title: productName,
			handle: excludeHandle,
			product_type: anchorProduct?.product_type || params.product_type || "",
			productType: anchorProduct?.productType || params.productType || "",
			tags: normalizeAnchorTags(anchorProduct?.tags).length
				? anchorProduct.tags
				: params.product_tags || params.tags || [],
			collections: anchorProduct?.collections || [],
		},
		collectionType,
	);
	const complementarySlots = getComplementarySlots(anchorSlot);
	const effectiveStyleIntent = normalizeStyleIntent(params.style_intent, userMessage);

	const anchorDark = /\b(preto|preta|black|navy|azul[\s-]?marinho|grafite|chumbo)\b/i.test(
		productName,
	);
	const messageTokens = tokenize(userMessage);
	const previousDescriptors = parseCsvList(params.exclude_handles);
	const previousSubtypes = new Set(
		previousDescriptors.map(detectSubtype).filter((s) => s !== "other"),
	);
	const previousColors = new Set(
		previousDescriptors.map(detectColorFamily).filter((c) => c !== "neutral"),
	);

	const baseEligible = [];
	for (let idx = 0; idx < rawList.length; idx++) {
		const product = rawList[idx];
		if (!product || product.published === false) continue;
		const handleKey = String(product.handle || "").trim().toLowerCase();
		if (!handleKey || excludedHandles.has(handleKey)) continue;

		const slot = classifyGarmentSlot(product);
		if (slot === "non-garment") continue;
		if (!detectGenderCompatible(product, targetGender)) continue;
		if (anchorSlot !== "unknown" && slot !== "unknown" && !complementarySlots.includes(slot)) {
			continue;
		}
		const formality = classifyFormality(product);
		baseEligible.push({ product, idx, slot, formality });
	}

	let styleMatchStatus = "exact";
	let intentFiltered = baseEligible;

	if (effectiveStyleIntent === "more_formal") {
		const formalMatches = baseEligible.filter((row) => row.formality === "formal");
		if (formalMatches.length > 0) {
			intentFiltered = formalMatches;
			styleMatchStatus = "exact";
		} else {
			const neutralMatches = baseEligible.filter((row) => row.formality === "neutral");
			if (neutralMatches.length > 0) {
				intentFiltered = neutralMatches;
				styleMatchStatus = "closest_available";
			} else {
				intentFiltered = [];
				styleMatchStatus = "no_match";
			}
		}
	} else if (effectiveStyleIntent === "more_casual") {
		const casualMatches = baseEligible.filter(
			(row) => row.formality === "casual" || row.formality === "heavy_casual",
		);
		if (casualMatches.length > 0) {
			intentFiltered = casualMatches;
			styleMatchStatus = "exact";
		} else {
			const neutralMatches = baseEligible.filter((row) => row.formality === "neutral");
			if (neutralMatches.length > 0) {
				intentFiltered = neutralMatches;
				styleMatchStatus = "closest_available";
			} else {
				intentFiltered = [];
				styleMatchStatus = "no_match";
			}
		}
	} else if (effectiveStyleIntent === "other_style") {
		if (baseEligible.length === 0) {
			intentFiltered = [];
			styleMatchStatus = "no_match";
		}
	} else if (baseEligible.length === 0) {
		styleMatchStatus = "no_match";
	}

	const scored = intentFiltered.map(({ product, idx, slot, formality }) => {
		let score = 50;
		const blob = buildProductBlob(product);
		const title = String(product.title || "").toLowerCase();
		const reasons = [];

		const slotRank = complementarySlots.indexOf(slot);
		if (slotRank === 0) {
			score += 36;
			reasons.push(`complementar_${slot}`);
		} else if (slotRank > 0) {
			score += 24;
			reasons.push(`complementar_${slot}`);
		} else if (slot === "unknown") {
			score -= 40;
			reasons.push("slot_unknown_fallback");
		}

		if (effectiveStyleIntent === "more_formal") {
			if (formality === "formal") {
				score += 45;
				reasons.push("style_more_formal");
			} else {
				reasons.push("closest_available");
			}
		} else if (effectiveStyleIntent === "more_casual") {
			if (formality === "casual" || formality === "heavy_casual") {
				score += 45;
				reasons.push("style_more_casual");
			} else {
				reasons.push("closest_available");
			}
		} else if (effectiveStyleIntent === "other_style") {
			const subtype = detectSubtype(blob);
			const color = detectColorFamily(blob);
			let diversePoints = 0;
			if (previousSubtypes.size > 0 && subtype !== "other" && !previousSubtypes.has(subtype)) {
				diversePoints += 22;
			}
			if (previousColors.size > 0 && color !== "neutral" && !previousColors.has(color)) {
				diversePoints += 14;
			}
			if (diversePoints > 0) {
				score += diversePoints;
				reasons.push("style_other_diverse");
			}
		}

		if (anchorDark && /\b(bege|beige|branco|white|claro|light|cru|off[\s-]?white)\b/i.test(title)) {
			score += 10;
			reasons.push("contraste_cor");
		}

		for (const term of messageTokens) {
			if (title.includes(term)) score += 2;
		}

		return { product, score, idx, reasons, slot };
	});

	scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
	const top = orderStylistCandidatesBySlot(scored, 12);

	const candidates = top.map(({ product, reasons, slot }) => {
		const handle = product.handle;
		const image = product.images?.[0]?.src || product.images?.[0] || "";
		return {
			handle,
			title: product.title,
			garment_slot: slot,
			url: storeUrl
				? `https://${storeUrl.replace(/^https?:\/\//, "")}/produtos/${handle}/`
				: "#",
			image_url: image,
			product_type: "",
			tags: Array.isArray(product.tags) ? product.tags : [],
			price_amount: null,
			currency_code: currency,
			in_stock: true,
			score_reason_tags: [...new Set(reasons)],
		};
	});

	return {
		candidates,
		style_match_status: candidates.length > 0 ? styleMatchStatus : "no_match",
		effective_style_intent: effectiveStyleIntent,
		anchor_slot: anchorSlot,
	};
}

export async function searchCatalogCandidates(session, nuvemshopApi, params) {
	const products = await listStoreProducts(session, nuvemshopApi, { maxPages: 4 });
	const storeUrl = session?.store?.url || "";
	const currency = session?.store?.currency || "BRL";
	return rankNuvemCatalogCandidates(products, params, { storeUrl, currency });
}

export async function getCatalogProductByHandle(session, nuvemshopApi, handle) {
	const product = await getProductByHandle(session, nuvemshopApi, handle);
	if (!product) return null;
	return {
		product,
		error: null,
	};
}

export async function recordSuggestionEvent(supabaseUpsert, shopKey, params) {
	const event = String(params.event || "").trim();
	const anchorHandle = String(params.anchor_handle || "").trim();
	const suggestedHandle = String(params.suggested_handle || "").trim();
	const impressionId = String(params.impression_id || "").trim();

	if (!event || !anchorHandle) {
		return { ok: false, error: "invalid_event" };
	}

	if (event === "impression") {
		let handles = [];
		try {
			handles = JSON.parse(String(params.suggested_handles || "[]"));
		} catch {
			handles = [];
		}
		const rows = (Array.isArray(handles) ? handles : [])
			.map((h) => String(h || "").trim())
			.filter(Boolean)
			.map((suggested) => ({
				shop_domain: shopKey,
				anchor_handle: anchorHandle,
				suggested_handle: suggested,
				impression_id: impressionId,
				impressions: 1,
				stylist_clicks: 0,
				atc: 0,
				updated_at: new Date().toISOString(),
			}));
		if (rows.length === 0) return { ok: true };
		await supabaseUpsert("widget_suggestion_pair_stats", rows, {
			onConflict: "shop_domain,anchor_handle,suggested_handle",
		}).catch(() => null);
		return { ok: true };
	}

	if (event === "stylist_click" || event === "atc") {
		const field = event === "stylist_click" ? "stylist_clicks" : "atc";
		await supabaseUpsert(
			"widget_suggestion_pair_stats",
			[
				{
					shop_domain: shopKey,
					anchor_handle: anchorHandle,
					suggested_handle: suggestedHandle,
					impression_id: impressionId,
					[field]: 1,
					updated_at: new Date().toISOString(),
				},
			],
			{ onConflict: "shop_domain,anchor_handle,suggested_handle" },
		).catch(() => null);
		return { ok: true };
	}

	return { ok: false, error: "unknown_event" };
}
