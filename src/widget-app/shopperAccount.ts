export const SHOPPER_SESSION_STORAGE_KEY = 'omafit_shopper_session_token_v1';
export const SHOPPER_ACCOUNT_TIMEOUT_MS = 10_000;

const OMAFIT_SUPABASE_URL_FALLBACK = 'https://lhkgnirolvbmomeduoaj.supabase.co';
const OMAFIT_SUPABASE_ANON_KEY_FALLBACK =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxoa2duaXJvbHZibW9tZWR1b2FqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDc3NjE2NDYsImV4cCI6MjA2MzMzNzY0Nn0.aSBMJMT8TiAqvdO_Z9D_oINLaQrFMZIK5IEQJG6KaOI';

function getSupabaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return String(env?.VITE_SUPABASE_URL || '').trim() || OMAFIT_SUPABASE_URL_FALLBACK;
}

function getSupabaseAnonKey(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return String(env?.VITE_SUPABASE_ANON_KEY || '').trim() || OMAFIT_SUPABASE_ANON_KEY_FALLBACK;
}

export type ShopperConsentScope =
  | 'account_profile_storage'
  | 'agentic_measurements_share'
  | 'merchant_reengagement_email'
  | 'merchant_reengagement_whatsapp';

export interface ShopperConsentInput {
  scope: ShopperConsentScope;
  status: 'granted' | 'revoked';
  consent_version: string;
  shop_domain?: string | null;
  platform?: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  source?: string;
}

export interface ShopperSessionSummary {
  id: string;
  email_masked: string;
  phone_masked?: string | null;
  locale?: string | null;
  first_name?: string | null;
  verified?: boolean;
}

export interface ShopperAuthProviders {
  google: boolean;
  apple: boolean;
  email: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isOpaqueShopperToken(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return trimmed.startsWith('omf_ses_') && trimmed.length >= 20 && !trimmed.includes('.');
}

export function normalizeShopperEmailInput(raw: unknown): string | null {
  const normalized = String(raw || '').trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) return null;
  return normalized;
}

export function readOpaqueShopperToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SHOPPER_SESSION_STORAGE_KEY);
    if (!isOpaqueShopperToken(raw)) return null;
    return raw.trim();
  } catch {
    return null;
  }
}

export function writeOpaqueShopperToken(token: string): boolean {
  if (!isOpaqueShopperToken(token)) return false;
  const clean = token.trim();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SHOPPER_SESSION_STORAGE_KEY, clean);
    }
  } catch {
    // Partitioned iframe storage fallback via postMessage below
  }
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: clean }, '*');
    }
  } catch {
    // Ignore cross-origin postMessage restrictions
  }
  return true;
}

export function clearOpaqueShopperToken(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SHOPPER_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: null }, '*');
    }
  } catch {
    // Ignore
  }
}

export function buildShopperAccountConsents(params: {
  agenticShareChecked: boolean;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  consentVersion?: string;
}): ShopperConsentInput[] {
  const version = params.consentVersion || 'v1';
  const list: ShopperConsentInput[] = [
    {
      scope: 'account_profile_storage',
      status: 'granted',
      consent_version: version,
      platform: params.platform,
      source: 'widget',
    },
  ];
  if (params.agenticShareChecked === true) {
    list.push({
      scope: 'agentic_measurements_share',
      status: 'granted',
      consent_version: version,
      platform: params.platform,
      source: 'widget',
    });
  }
  return list;
}

export function getShopperOAuthCallbackUrl(): string {
  return 'https://omafit-production.up.railway.app/oauth/shopper-callback';
}

export function getShopperOAuthOrigin(): string {
  return new URL(getShopperOAuthCallbackUrl()).origin;
}

export function generateOAuthNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildShopperOAuthPopupUrl(params: {
  provider: 'google' | 'apple';
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop';
  locale: string;
  agenticShareChecked: boolean;
  tryonSessionId?: string | null;
  openerOrigin?: string;
  oauthNonce?: string;
}): string {
  const supabaseUrl = getSupabaseUrl().replace(/\/$/, '');
  const callback = new URL(getShopperOAuthCallbackUrl());
  callback.searchParams.set('shop_domain', params.shopDomain);
  callback.searchParams.set('public_id', params.publicId);
  callback.searchParams.set('device_id', params.deviceId);
  callback.searchParams.set('platform', params.platform);
  callback.searchParams.set('locale', params.locale);
  callback.searchParams.set('agentic', params.agenticShareChecked ? '1' : '0');
  if (params.tryonSessionId) callback.searchParams.set('tryon_session_id', params.tryonSessionId);
  if (params.openerOrigin) callback.searchParams.set('opener_origin', params.openerOrigin);
  if (params.oauthNonce) callback.searchParams.set('oauth_nonce', params.oauthNonce);

  const authUrl = new URL(`${supabaseUrl}/auth/v1/authorize`);
  authUrl.searchParams.set('provider', params.provider);
  authUrl.searchParams.set('redirect_to', callback.toString());
  return authUrl.toString();
}

async function postShopperAccount<T>(
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
  timeoutMs = SHOPPER_ACCOUNT_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; data: T | null; errorCode?: string; timedOut?: boolean }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const anonKey = getSupabaseAnonKey();
  const url = `${getSupabaseUrl().replace(/\/$/, '')}/functions/v1/shopper-account`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
        ...(extraHeaders || {}),
      },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: json,
        errorCode: json?.error || `http_${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: null,
      errorCode: isAbort ? 'timeout' : 'network_error',
      timedOut: isAbort,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchShopperAuthProviders(): Promise<ShopperAuthProviders> {
  const res = await postShopperAccount<{ ok: boolean; providers?: ShopperAuthProviders }>({
    action: 'providers',
  });
  if (res.ok && res.data?.providers) return res.data.providers;
  return { google: true, apple: false, email: true };
}

export async function checkShopperAccountSession(params: {
  sessionToken: string;
  shopDomain: string;
  tryonSessionId?: string | null;
}) {
  if (!isOpaqueShopperToken(params.sessionToken)) {
    return { ok: false, status: 401, data: null, errorCode: 'invalid_token' };
  }
  return postShopperAccount<{
    ok: boolean;
    authenticated: boolean;
    shopper?: ShopperSessionSummary;
  }>(
    {
      action: 'session',
      shop_domain: params.shopDomain,
      session_token: params.sessionToken,
      ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
    },
    { Authorization: `Bearer ${params.sessionToken}` },
  );
}

export async function saveShopperEmailAsync(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  return postShopperAccount<{
    ok: boolean;
    status: string;
    email_masked?: string;
    message?: string;
  }>({
    action: 'save-email',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    email: params.email,
    consents: params.consents,
    locale: params.locale || 'pt-BR',
    platform: params.platform,
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}

const SHOPPER_FIRST_NAME_MAX_LEN = 30;
const SHOPPER_FIRST_NAME_STRICT_RE = /^\p{L}(?:[\p{L}'’\-]{0,28}\p{L})?$/u;

export function sanitizeShopperFirstName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('@') || /[\r\n\t]/.test(trimmed)) return null;
  if (trimmed.length > SHOPPER_FIRST_NAME_MAX_LEN) return null;
  if (!SHOPPER_FIRST_NAME_STRICT_RE.test(trimmed)) return null;
  return trimmed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function prependShopperFirstNameGreeting(
  text: string,
  firstName: string | null | undefined,
  language: 'pt' | 'en' | 'es' = 'pt',
): string {
  const cleanText = String(text || '').trim();
  const safe = sanitizeShopperFirstName(firstName);
  if (!cleanText || !safe) return cleanText;
  const alreadyMentions = new RegExp(`(^|[^\p{L}])${escapeRegExp(safe)}([^\p{L}]|$)`, 'iu').test(
    cleanText,
  );
  if (alreadyMentions) return cleanText;
  if (language === 'en') return `Hi ${safe}! ${cleanText}`;
  if (language === 'es') return `¡Hola, ${safe}! ${cleanText}`;
  return `Oi, ${safe}! ${cleanText}`;
}
