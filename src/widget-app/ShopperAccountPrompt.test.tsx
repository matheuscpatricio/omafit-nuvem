import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ShopperAccountPrompt } from './ShopperAccountPrompt';

describe('ShopperAccountPrompt post-Google WhatsApp regression', () => {
  it('declares saveFg before the pendingSocialWhatsapp early return (no TDZ ReferenceError)', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/widget-app/ShopperAccountPrompt.tsx'),
      'utf8',
    );
    const declIdx = src.indexOf('const saveFg =');
    const earlyReturnIdx = src.indexOf('if (pendingSocialWhatsapp)');
    const firstUseIdx = src.indexOf('color: saveFg');

    expect(declIdx).toBeGreaterThan(-1);
    expect(earlyReturnIdx).toBeGreaterThan(-1);
    expect(firstUseIdx).toBeGreaterThan(-1);
    expect(declIdx).toBeLessThan(earlyReturnIdx);
    expect(declIdx).toBeLessThan(firstUseIdx);
  });

  it('renders cleanly on initial mount with whatsapp capture enabled', () => {
    const html = renderToStaticMarkup(
      React.createElement(ShopperAccountPrompt, {
        shopDomain: 'maroni.myshopify.com',
        publicId: 'pub_maroni',
        tryonSessionId: 'try_123',
        language: 'pt',
        primaryColor: '#1D1D1F',
        collectEmail: true,
        collectWhatsapp: true,
        onVerified: vi.fn(),
        onSkip: vi.fn(),
      }),
    );
    expect(html).toContain('omafit-shopper-account-card');
  });
});
