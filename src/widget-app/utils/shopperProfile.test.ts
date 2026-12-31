import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendTryonHistory,
  fetchShopperProfile,
  recordShopperProfileEvent,
  resetShopperProfileFetchCache,
  setShopperDeviceIdFromParent,
} from './shopperProfile';

describe('shopperProfile public_id guards & 404 dedupe', () => {
  afterEach(() => {
    resetShopperProfileFetchCache();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('skips network calls when publicId is empty instead of firing HTTP 400', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const profile = await fetchShopperProfile({
      shopDomain: 'nuvemshop/6994912',
      publicId: '',
    });
    const history = await appendTryonHistory(
      { shopDomain: 'nuvemshop/6994912', publicId: '   ' },
      { productHandle: 'sueter-preto-de-la' },
    );
    await recordShopperProfileEvent(
      { shopDomain: 'nuvemshop/6994912', publicId: '' },
      'widget_opened',
    );

    expect(profile).toBeNull();
    expect(history).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent and repeated 404 GET shopper-profile calls on mount for a new device', async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    });
    setShopperDeviceIdFromParent('11111111-2222-4333-8444-555555555555');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const cfg = {
      shopDomain: 'nuvemshop/6994912',
      publicId: 'wgt_pub_81e53747f5f50619bc6be5c6',
    };

    const [r1, r2] = await Promise.all([fetchShopperProfile(cfg), fetchShopperProfile(cfg)]);
    const r3 = await fetchShopperProfile(cfg);
    const r4 = await fetchShopperProfile(cfg);

    expect(r1).toBeNull();
    expect(r2).toBeNull();
    expect(r3).toBeNull();
    expect(r4).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
