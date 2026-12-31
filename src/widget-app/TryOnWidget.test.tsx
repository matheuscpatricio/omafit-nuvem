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
import { SizeCalculator } from './SizeCalculator';

describe('TryOnWidget mount, TDZ & public_id regressions', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/widget-app/TryOnWidget.tsx'),
    'utf8',
  );

  it('declares effectiveShopDomain and setStep before the shopper capture useEffects (no TDZ ReferenceError)', () => {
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

  it('sends public_id in tryon-upload-url, tryon-status, and both validate-size payloads', () => {
    const uploadFnIdx = src.indexOf('async function uploadTryOnModelImage(');
    const uploadFnSlice = src.slice(uploadFnIdx, uploadFnIdx + 700);
    expect(uploadFnSlice).toContain('public_id: resolvedPublicId');

    const statusFnIdx = src.indexOf('function buildTryonStatusUrl(');
    const statusFnSlice = src.slice(statusFnIdx, statusFnIdx + 700);
    expect(statusFnSlice).toContain("url.searchParams.set('public_id', cleanPublicId)");
    expect(src).toContain('buildTryonStatusUrl(predictionId, effectiveShopDomainRef.current || effectiveShopDomain, publicIdRef.current || publicId)');

    const validateMatches = [...src.matchAll(/public_id:\s*String\(publicIdRef\.current \|\| publicId/g)];
    expect(validateMatches.length).toBeGreaterThanOrEqual(2);
  });

  it('preserves SizeCalculator fields when going back from photo step', () => {
    expect(src).toContain('initialData={sizeData}');
    const html = renderToStaticMarkup(
      React.createElement(SizeCalculator, {
        onComplete: () => {},
        onContinueWithoutPhoto: () => {},
        defaultGender: 'male',
        forcedGender: 'male',
        language: 'pt',
        initialData: {
          gender: 'male',
          height: 175,
          weight: 75,
          bodyType: 1.0,
          fit: 1.0,
          bodyTypeIndex: 0,
          fitIndex: 1,
          ageYears: 30,
          confirmedAdult: true,
        },
      }),
    );
    expect(html).toContain('value="175"');
    expect(html).toContain('value="75"');
    expect(html).not.toContain('disabled=""');
  });

  it('re-triggers loadSizeChart on Continuar sem foto even when gender did not change', () => {
    expect(src).toContain('setFormOnlySizingRequestSeq((n) => n + 1);');
    const depsIdx = src.indexOf('loadSizeChart();');
    const depsSlice = src.slice(depsIdx, depsIdx + 260);
    expect(depsSlice).toContain('formOnlySizingRequestSeq');
  });

  it('mounts and renders cleanly without throwing ReferenceError', () => {
    const html = renderToStaticMarkup(
      React.createElement(TryOnWidget, {
        isOpen: true,
        onClose: vi.fn(),
        publicId: 'wgt_pub_81e53747f5f50619bc6be5c6',
        shopDomain: 'nuvemshop/6994912',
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
