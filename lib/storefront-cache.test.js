import { describe, expect, it, vi } from "vitest";
import { createStorefrontCache } from "./storefront-cache.js";

describe("createStorefrontCache", () => {
	it("returns MISS then HIT within fresh TTL and deduplicates concurrent loads", async () => {
		let currentTime = 1_000;
		const cache = createStorefrontCache({
			freshTtlMs: 120_000,
			staleTtlMs: 300_000,
			now: () => currentTime,
		});
		const loader = vi.fn(async () => ({ ok: true }));

		const [a, b] = await Promise.all([
			cache.getOrLoad("6215149", "cfg:6215149", loader),
			cache.getOrLoad("6215149", "cfg:6215149", loader),
		]);
		expect(a.status).toBe("MISS");
		expect(b.status).toBe("MISS");
		expect(loader).toHaveBeenCalledTimes(1);

		currentTime += 60_000;
		const hit = await cache.getOrLoad("6215149", "cfg:6215149", loader);
		expect(hit.status).toBe("HIT");
		expect(hit.value).toEqual({ ok: true });
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it("serves STALE while revalidating in background between freshTtl and staleTtl", async () => {
		let currentTime = 1_000;
		let version = 1;
		const cache = createStorefrontCache({
			freshTtlMs: 120_000,
			staleTtlMs: 300_000,
			now: () => currentTime,
		});
		const loader = vi.fn(async () => ({ version: version++ }));

		await cache.getOrLoad("100", "cfg:100", loader);
		currentTime += 150_000;

		const stale = await cache.getOrLoad("100", "cfg:100", loader);
		expect(stale.status).toBe("STALE");
		expect(stale.value).toEqual({ version: 1 });

		await new Promise((resolve) => setTimeout(resolve, 0));

		const refreshed = await cache.getOrLoad("100", "cfg:100", loader);
		expect(refreshed.status).toBe("HIT");
		expect(refreshed.value).toEqual({ version: 2 });
	});

	it("invalidates all keys for a store immediately without affecting other stores", async () => {
		const cache = createStorefrontCache();
		await cache.getOrLoad("100", "cfg:100", async () => ({ v: 1 }));
		await cache.getOrLoad("100", "cat:100:camisa", async () => ({ c: 1 }));
		await cache.getOrLoad("200", "cfg:200", async () => ({ v: 2 }));

		const removed = cache.invalidateStore("100");
		expect(removed).toBe(2);
		expect(cache.size()).toBe(1);

		const store200 = await cache.getOrLoad("200", "cfg:200", async () => ({ v: 99 }));
		expect(store200.status).toBe("HIT");
		expect(store200.value).toEqual({ v: 2 });
	});
});
