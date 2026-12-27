const DEFAULT_FRESH_TTL_MS = 120_000;
const DEFAULT_STALE_TTL_MS = 300_000;
const DEFAULT_MAX_ENTRIES = 2000;

export const STOREFRONT_CACHE_CONTROL =
	"public, max-age=120, stale-while-revalidate=180";

export function createStorefrontCache({
	freshTtlMs = DEFAULT_FRESH_TTL_MS,
	staleTtlMs = DEFAULT_STALE_TTL_MS,
	maxEntries = DEFAULT_MAX_ENTRIES,
	now = () => Date.now(),
} = {}) {
	const entries = new Map();
	const keysByStore = new Map();
	const inFlight = new Map();

	function normalizeStoreId(storeId) {
		return String(storeId || "").trim().toLowerCase();
	}

	function trackStoreKey(storeId, key) {
		const sid = normalizeStoreId(storeId);
		if (!sid) return;
		let set = keysByStore.get(sid);
		if (!set) {
			set = new Set();
			keysByStore.set(sid, set);
		}
		set.add(key);
	}

	function deleteKey(key) {
		const existing = entries.get(key);
		entries.delete(key);
		inFlight.delete(key);
		if (existing?.storeId) {
			const set = keysByStore.get(existing.storeId);
			if (set) {
				set.delete(key);
				if (set.size === 0) keysByStore.delete(existing.storeId);
			}
		}
	}

	function enforceLimit() {
		while (entries.size > maxEntries) {
			const oldestKey = entries.keys().next().value;
			if (oldestKey === undefined) break;
			deleteKey(oldestKey);
		}
	}

	function setEntry(storeId, key, value) {
		const sid = normalizeStoreId(storeId);
		const t = now();
		entries.delete(key);
		entries.set(key, {
			storeId: sid,
			value,
			freshUntil: t + freshTtlMs,
			staleUntil: t + Math.max(freshTtlMs, staleTtlMs),
		});
		trackStoreKey(sid, key);
		enforceLimit();
		return value;
	}

	async function runLoader(storeId, key, loader) {
		let promise = inFlight.get(key);
		if (!promise) {
			promise = Promise.resolve()
				.then(() => loader())
				.then((value) => {
					setEntry(storeId, key, value);
					return value;
				})
				.finally(() => {
					if (inFlight.get(key) === promise) {
						inFlight.delete(key);
					}
				});
			inFlight.set(key, promise);
		}
		return promise;
	}

	async function getOrLoad(storeId, key, loader) {
		const t = now();
		const cached = entries.get(key);
		if (cached && t < cached.freshUntil) {
			return { value: cached.value, status: "HIT" };
		}
		if (cached && t < cached.staleUntil) {
			void runLoader(storeId, key, loader).catch(() => {});
			return { value: cached.value, status: "STALE" };
		}
		const value = await runLoader(storeId, key, loader);
		return { value, status: "MISS" };
	}

	function invalidateStore(storeId) {
		const sid = normalizeStoreId(storeId);
		if (!sid) return 0;
		const set = keysByStore.get(sid);
		if (!set) return 0;
		const keys = Array.from(set);
		for (const key of keys) {
			deleteKey(key);
		}
		return keys.length;
	}

	function clear() {
		entries.clear();
		keysByStore.clear();
		inFlight.clear();
	}

	function size() {
		return entries.size;
	}

	return {
		getOrLoad,
		invalidateStore,
		clear,
		size,
	};
}
