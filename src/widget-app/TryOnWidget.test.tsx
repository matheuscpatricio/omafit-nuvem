import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase-client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    functions: {
      invoke: async () => ({ data: null, error: null }),
    },
  },
}));

import { TryOnWidget } from './TryOnWidget';

describe('TryOnWidget mount & TDZ regression', () => {
  it('declares effectiveShopDomain and setStep before the shopper capture useEffects (no TDZ ReferenceError)', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/widget-app/TryOnWidget.tsx'),
      'utf8',
    );
    const effectiveDomainDeclIdx = src.indexOf('const effectiveShopDomain =');
    const setStepDeclIdx = src.indexOf("const [step, setStep] =");
    const fetchCaptureEffectIdx = src.indexOf('void fetchShopperCaptureConfig({ shopDomain: effectiveShopDomain');
    const shopperAccountEffectIdx = src.indexOf('verifiedShopperFirstNameRef.current = sanitizeShopperFirstName');

    expect(effectiveDomainDeclIdx).toBeGreaterThan(-1);
    expect(setStepDeclIdx).toBeGreaterThan(-1);
    expect(fetchCaptureEffectIdx).toBeGreaterThan(-1);
    expect(shopperAccountEffectIdx).toBeGreaterThan(-1);
    expect(effectiveDomainDeclIdx).toBeLessThan(fetchCaptureEffectIdx);
    expect(setStepDeclIdx).toBeLessThan(shopperAccountEffectIdx);
  });

  it('mounts and renders cleanly without throwing ReferenceError', () => {
    const html = renderToStaticMarkup(
      React.createElement(TryOnWidget, {
        isOpen: true,
        onClose: vi.fn(),
        publicId: 'nuvem_store_6994912',
        shopDomain: 'arrascaneta.lojavirtualnuvem.com.br',
        storeName: 'Arrascaneta',
        productId: '333528924',
        productName: 'Suéter Preto de Lã',
        productHandle: 'sueter-preto-de-la',
        productImages: [
          'https://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-640-0.webp',
        ],
        language: 'pt',
      }),
    );

    expect(html.length).toBeGreaterThan(0);
    expect(html).not.toContain('Cannot access');
  });
});
