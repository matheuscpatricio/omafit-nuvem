/**
 * Atualização do contador do carrinho nos temas Nuvemshop depois que o provador
 * adiciona um produto. Melhor esforço: qualquer falha é ignorada.
 *
 * Os temas da Nuvemshop mostram a quantidade em ".js-cart-widget-amount"
 * (também "#cart-amount" / ".cart-amount" em alguns temas). O próprio script da
 * loja lê o carrinho com POST /cart/update/ sem parâmetros, que só devolve o
 * carrinho atual.
 */

export const NUVEM_CART_COUNT_SELECTORS = [
	".js-cart-widget-amount",
	"#cart-amount",
	".cart-amount",
	"[data-cart-count]",
	"[data-component='cart-amount']",
];

type CartLike = {
	products?: Array<{ quantity?: number | string }>;
	items?: Array<{ quantity?: number | string }>;
} | null;

export function countCartItems(payload: unknown): number | null {
	if (!payload || typeof payload !== "object") return null;
	const root = payload as Record<string, unknown>;
	const cart = (
		root.cart && typeof root.cart === "object" ? root.cart : root
	) as CartLike;
	const lines = Array.isArray(cart?.products)
		? cart?.products
		: Array.isArray(cart?.items)
			? cart?.items
			: null;
	if (!lines) return null;
	let total = 0;
	for (const line of lines) {
		const q = Number(line?.quantity);
		if (Number.isFinite(q) && q > 0) total += q;
	}
	return total;
}

export function applyCartCountToDom(doc: Document, count: number): number {
	let updated = 0;
	const seen = new Set<Element>();
	for (const selector of NUVEM_CART_COUNT_SELECTORS) {
		let nodes: Element[] = [];
		try {
			nodes = Array.from(doc.querySelectorAll(selector));
		} catch {
			nodes = [];
		}
		for (const node of nodes) {
			if (seen.has(node)) continue;
			seen.add(node);
			try {
				node.textContent = String(count);
				if (count > 0) node.classList?.remove("d-none");
				updated += 1;
			} catch {
				// ignora
			}
		}
	}
	return updated;
}

function dispatchCartEvents(doc: Document): void {
	for (const name of ["cart.released", "cart:updated", "cart:refresh"]) {
		try {
			doc.dispatchEvent(
				new CustomEvent(name, {
					bubbles: true,
					detail: { source: "omafit_tryon" },
				}),
			);
		} catch {
			// ignora
		}
	}
}

async function readCart(win: Window): Promise<unknown> {
	const res = await win.fetch("/cart/update/", {
		method: "POST",
		credentials: "same-origin",
		headers: { "X-Requested-With": "XMLHttpRequest" },
	});
	if (!res.ok) return null;
	return await res.json();
}

/** Busca o carrinho e atualiza o contador do tema. Tenta de novo porque o add é assíncrono. */
export async function refreshNuvemshopCartCount(
	win: Window = window,
	options: { delaysMs?: number[]; previousCount?: number | null } = {},
): Promise<number | null> {
	const delays = options.delaysMs ?? [600, 1200, 2000];
	let last: number | null = null;
	for (const delay of delays) {
		await new Promise((resolve) => win.setTimeout(resolve, delay));
		try {
			const count = countCartItems(await readCart(win));
			if (count == null) continue;
			last = count;
			applyCartCountToDom(win.document, count);
			dispatchCartEvents(win.document);
			if (options.previousCount == null || count > options.previousCount)
				return count;
		} catch {
			// melhor esforço
		}
	}
	return last;
}

export function readCurrentCartCountFromDom(doc: Document): number | null {
	try {
		const node = doc.querySelector(".js-cart-widget-amount");
		const n = Number(String(node?.textContent || "").trim());
		return node && Number.isFinite(n) ? n : null;
	} catch {
		return null;
	}
}
