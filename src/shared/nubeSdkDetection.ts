export const NUBESDK_PDP_CTA_SLOT_SELECTORS = [
	'[data-nubesdk-slot="before_product_detail_add_to_cart"]',
	'[data-nubesdk-slot="after_product_detail_add_to_cart"]',
] as const;

export type NubeSdkDetectionWindow = {
	__omafitSdkActive?: boolean;
	NubeSDKPreact?: unknown;
};

export type NubeSdkDetectionNode = {
	childElementCount?: number;
	children?: { length: number };
	textContent?: string | null;
	getAttribute?: (name: string) => string | null;
};

export type NubeSdkDetectionDocument = {
	getElementById: (id: string) => NubeSdkDetectionNode | null;
	querySelector: (selector: string) => NubeSdkDetectionNode | null;
	querySelectorAll?: (selector: string) => ArrayLike<NubeSdkDetectionNode>;
	documentElement?: Node | null;
	body?: Node | null;
};

function hasRenderedContent(node: NubeSdkDetectionNode | null | undefined): boolean {
	if (!node) return false;
	if (typeof node.childElementCount === "number" && node.childElementCount > 0) {
		return true;
	}
	if (node.children && node.children.length > 0) {
		return true;
	}
	return Boolean(String(node.textContent || "").trim());
}

/**
 * Verifica se o tema atual expõe ao menos um slot de CTA da PDP usado pelo
 * Omafit no NubeSDK. Lojas com FTP aberto / tema customizado sem esses slots
 * nao conseguem exibir o CTA via NubeSDK e devem usar o fallback legado.
 */
export function hasNubeSdkPdpCtaSlot(
	doc: NubeSdkDetectionDocument | null | undefined = typeof document !== "undefined"
		? document
		: null,
): boolean {
	if (!doc) return false;
	return NUBESDK_PDP_CTA_SLOT_SELECTORS.some((selector) => Boolean(doc.querySelector(selector)));
}

/**
 * Verifica se algum slot de CTA da PDP do NubeSDK ja tem conteudo montado
 * (por exemplo quando o NubeSDK carrega assincronamente depois do legado).
 */
export function hasNubeSdkMountedPdpCta(
	doc: NubeSdkDetectionDocument | null | undefined = typeof document !== "undefined"
		? document
		: null,
): boolean {
	if (!doc) return false;
	for (const selector of NUBESDK_PDP_CTA_SLOT_SELECTORS) {
		if (typeof doc.querySelectorAll === "function") {
			const nodes = doc.querySelectorAll(selector);
			for (let i = 0; i < nodes.length; i += 1) {
				if (hasRenderedContent(nodes[i])) return true;
			}
		} else if (hasRenderedContent(doc.querySelector(selector))) {
			return true;
		}
	}
	return false;
}

/**
 * Verifica se o runtime real do NubeSDK esta presente na pagina.
 * Containers estaticos vazios do tema (`#nubesdk-root`, `#nubesdk-runtime`,
 * `[data-nubesdk-slot]` sem filhos) NAO contam como runtime ativo.
 */
export function hasNubeSdkRuntimeSignal(
	doc: NubeSdkDetectionDocument | null | undefined = typeof document !== "undefined"
		? document
		: null,
	win: NubeSdkDetectionWindow | null | undefined = typeof window !== "undefined"
		? (window as NubeSdkDetectionWindow)
		: null,
): boolean {
	if (win?.__omafitSdkActive === true) return true;
	if (Boolean(win?.NubeSDKPreact)) return true;
	if (!doc) return false;
	if (doc.getElementById("nube-sdk-script")) return true;
	if (doc.querySelector('script[src*="vanilla-adapter"]')) return true;
	if (hasRenderedContent(doc.getElementById("nubesdk-runtime"))) return true;
	return false;
}

/**
 * Decide se o NubeSDK esta efetivamente ativo nesta pagina de produto e capaz
 * de renderizar o CTA do Omafit (evitando tanto duplicacao quanto pagina sem
 * widget em lojas sem rollout do NubeSDK ou com FTP aberto sem slots).
 */
export function isNubeSdkActiveOnPage(
	doc: NubeSdkDetectionDocument | null | undefined = typeof document !== "undefined"
		? document
		: null,
	win: NubeSdkDetectionWindow | null | undefined = typeof window !== "undefined"
		? (window as NubeSdkDetectionWindow)
		: null,
): boolean {
	if (win?.__omafitSdkActive === true) return true;
	if (hasNubeSdkMountedPdpCta(doc)) return true;
	if (!hasNubeSdkRuntimeSignal(doc, win)) return false;
	return hasNubeSdkPdpCtaSlot(doc);
}

type CoexistenceObserverLike = {
	observe: (target: Node, options?: MutationObserverInit) => void;
	disconnect: () => void;
};

type CoexistenceObserverCtor = new (callback: () => void) => CoexistenceObserverLike;

/**
 * Observa mutacoes leves no DOM para desmontar o CTA legado imediatamente caso
 * o runtime do NubeSDK carregue assincronamente depois ou preencha um slot de
 * CTA na PDP. Desconecta automaticamente assim que dispara.
 */
export function watchNubeSdkCoexistence(
	onSdkDetected: () => void,
	options?: {
		doc?: NubeSdkDetectionDocument | null;
		win?: NubeSdkDetectionWindow | null;
		ObserverCtor?: CoexistenceObserverCtor | null;
	},
): () => void {
	const doc =
		options?.doc !== undefined
			? options.doc
			: typeof document !== "undefined"
				? document
				: null;
	const win =
		options?.win !== undefined
			? options.win
			: typeof window !== "undefined"
				? (window as NubeSdkDetectionWindow)
				: null;
	const ObserverCtor =
		options?.ObserverCtor !== undefined
			? options.ObserverCtor
			: typeof MutationObserver !== "undefined"
				? (MutationObserver as unknown as CoexistenceObserverCtor)
				: null;

	let stopped = false;
	let observer: CoexistenceObserverLike | null = null;

	const stop = () => {
		if (stopped) return;
		stopped = true;
		observer?.disconnect();
		observer = null;
	};

	const check = () => {
		if (stopped) return false;
		if (!isNubeSdkActiveOnPage(doc, win)) return false;
		stop();
		onSdkDetected();
		return true;
	};

	if (check()) return stop;
	if (!ObserverCtor || !doc) return stop;

	const root = doc.documentElement || doc.body;
	if (!root) return stop;

	observer = new ObserverCtor(() => {
		check();
	});
	observer.observe(root, { childList: true, subtree: true });
	return stop;
}
