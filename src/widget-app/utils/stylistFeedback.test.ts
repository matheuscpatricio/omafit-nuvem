import { describe, expect, it } from 'vitest';
import { resolvePriorTryOnBaseUrl, wantsStylistProductSuggestions } from './stylistIntent';
import { formatCatalogPrice } from './stylistContext';

describe('nuvem stylist feedback: question vs combination intent', () => {
  it('suppresses product cards on plain size/fit/fabric questions (pt/es/en)', () => {
    for (const message of [
      'O G não fica bom?',
      'Esse tecido esquenta?',
      '¿La L no queda bien?',
      'Does size L fit me?',
    ]) {
      expect(
        wantsStylistProductSuggestions({
          message,
          intencaoUsuario: 'custom_message',
          interactionCount: 1,
        }),
      ).toBe(false);
    }
  });

  it('allows product cards on explicit combination requests & style buttons', () => {
    for (const message of [
      'O que combina com esse sobretudo?',
      '¿Qué combina con este abrigo?',
      'What pairs well with this coat?',
    ]) {
      expect(
        wantsStylistProductSuggestions({
          message,
          intencaoUsuario: 'custom_message',
          interactionCount: 1,
        }),
      ).toBe(true);
    }
    expect(
      wantsStylistProductSuggestions({
        message: 'Mais casual',
        styleIntent: 'more_casual',
        intencaoUsuario: 'custom_message',
        interactionCount: 1,
      }),
    ).toBe(true);
  });

  it('suppresses unsolicited cards on opening turn', () => {
    expect(
      wantsStylistProductSuggestions({
        message: 'Combinar outfit com Sobretudo',
        intencaoUsuario: 'consultor_outfit_inicial',
        interactionCount: 0,
      }),
    ).toBe(false);
  });

  it('resolves previous generated try-on output URL as base person image', () => {
    expect(
      resolvePriorTryOnBaseUrl('https://cdn.example.com/tryon-1.png', null),
    ).toBe('https://cdn.example.com/tryon-1.png');
    expect(
      resolvePriorTryOnBaseUrl('', 'https://cdn.example.com/tryon-fallback.png'),
    ).toBe('https://cdn.example.com/tryon-fallback.png');
    expect(resolvePriorTryOnBaseUrl(null, null)).toBeNull();
  });

  it('formats suggested product prices using store currency (never hardcoded USD)', () => {
    expect(formatCatalogPrice(400, 'BRL', 'pt')).toContain('R$');
    expect(formatCatalogPrice(400, 'USD', 'pt')).toContain('US$');
  });
});
