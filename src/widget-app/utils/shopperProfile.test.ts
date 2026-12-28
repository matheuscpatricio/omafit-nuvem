import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendTryonHistory,
  fetchShopperProfile,
  recordShopperProfileEvent,
} from './shopperProfile';

describe('shopperProfile public_id guards', () => {
  afterEach(() => {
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
});
