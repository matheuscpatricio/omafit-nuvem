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

export interface ShopperCaptureConfig {
  captureEmailEnabled: boolean;
  captureWhatsappEnabled: boolean;
}

export type ShopperCaptureMode = 'both' | 'email_only' | 'whatsapp_only' | 'none';

export function resolveShopperCaptureConfig(
  raw?: {
    captureEmailEnabled?: boolean | null;
    captureWhatsappEnabled?: boolean | null;
    capture_email_enabled?: boolean | null;
    capture_whatsapp_enabled?: boolean | null;
  } | null,
): ShopperCaptureConfig {
  const emailRaw = raw?.captureEmailEnabled ?? raw?.capture_email_enabled;
  const whatsappRaw = raw?.captureWhatsappEnabled ?? raw?.capture_whatsapp_enabled;
  return {
    captureEmailEnabled: typeof emailRaw === 'boolean' ? emailRaw : true,
    captureWhatsappEnabled: typeof whatsappRaw === 'boolean' ? whatsappRaw : true,
  };
}

export function getShopperCaptureMode(config: ShopperCaptureConfig): ShopperCaptureMode {
  if (config.captureEmailEnabled && config.captureWhatsappEnabled) return 'both';
  if (config.captureEmailEnabled) return 'email_only';
  if (config.captureWhatsappEnabled) return 'whatsapp_only';
  return 'none';
}

export function shouldPromptWhatsappAfterSocialLogin(params: {
  captureWhatsappEnabled: boolean;
  submittedPhoneE164?: string | null;
  existingPhoneMasked?: string | null;
}): boolean {
  const hasExisting = Boolean(String(params.existingPhoneMasked || '').trim());
  return Boolean(params.captureWhatsappEnabled) && !params.submittedPhoneE164 && !hasExisting;
}

export interface ShopperAuthProviders {
  google: boolean;
  apple: boolean;
  email: boolean;
  googleClientId?: string | null;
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

const E164_RE = /^\+[1-9]\d{7,14}$/;

/**
 * Normalizes a shopper WhatsApp / phone input to E.164 (e.g. "+5511999999999").
 * In Portuguese ("pt"), 10- or 11-digit Brazilian numbers without country code default to "+55".
 * Returns null when empty or invalid.
 */
export function normalizeShopperPhoneToE164(
  raw: unknown,
  language: "pt" | "en" | "es" = "pt",
): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  let cleaned = trimmed.replace(/[\s().-]+/g, "");
  if (cleaned.startsWith("00")) {
    cleaned = "+" + cleaned.slice(2);
  }

  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(/\D/g, "");
    const candidate = "+" + digits;
    return E164_RE.test(candidate) ? candidate : null;
  }

  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return null;

  if (language === "pt") {
    if (digits.length === 10 || digits.length === 11) {
      const candidate = "+55" + digits;
      return E164_RE.test(candidate) ? candidate : null;
    }
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
      const candidate = "+" + digits;
      return E164_RE.test(candidate) ? candidate : null;
    }
  }

  return null;
}

/**
 * Formats a WhatsApp input with a friendly Brazilian mask when typing local digits in Portuguese,
 * while preserving explicit international "+..." inputs cleanly.
 */
export function formatShopperPhoneInput(
  raw: string,
  language: "pt" | "en" | "es" = "pt",
): string {
  const trimmedStart = raw.replace(/^\s+/, "");
  if (!trimmedStart) return "";
  if (trimmedStart.startsWith("+")) {
    const digits = trimmedStart.slice(1).replace(/[^\d\s-]/g, "");
    return "+" + digits.slice(0, 18);
  }
  if (language !== "pt") {
    return trimmedStart.replace(/[^\d+\s()-]/g, "").slice(0, 20);
  }
  const digits = trimmedStart.replace(/\D/g, "").slice(0, 13);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  return "+" + digits;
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
  whatsappOptIn?: boolean;
  shopDomain?: string | null;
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
  if (params.whatsappOptIn === true) {
    list.push({
      scope: 'merchant_reengagement_whatsapp',
      status: 'granted',
      consent_version: version,
      shop_domain: params.shopDomain ?? null,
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
  phoneE164?: string | null;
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
  if (params.phoneE164) callback.searchParams.set('phone_e164', params.phoneE164);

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
  const res = await postShopperAccount<{
    ok: boolean;
    providers?: ShopperAuthProviders;
    googleClientId?: string | null;
  }>({
    action: 'providers',
  });
  if (res.ok && res.data?.providers) {
    const rawId = res.data.providers.googleClientId ?? res.data.googleClientId ?? null;
    const googleClientId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null;
    return { ...res.data.providers, googleClientId };
  }
  return { google: true, apple: false, email: true, googleClientId: null };
}

export async function fetchShopperCaptureConfig(params: {
  shopDomain: string;
  publicId: string;
}): Promise<ShopperCaptureConfig> {
  const res = await postShopperAccount<{
    ok: boolean;
    captureEmailEnabled?: boolean;
    captureWhatsappEnabled?: boolean;
    capture_email_enabled?: boolean;
    capture_whatsapp_enabled?: boolean;
  }>({
    action: 'capture-config',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
  });
  if (res.ok && res.data) {
    return resolveShopperCaptureConfig(res.data);
  }
  return { captureEmailEnabled: true, captureWhatsappEnabled: true };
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

export async function updateShopperPhoneAsync(params: {
  sessionToken: string;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  phoneE164: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  return postShopperAccount<{
    ok: boolean;
    status?: string;
    shopper?: ShopperSessionSummary | null;
    phone_masked?: string | null;
    message?: string;
  }>({
    action: 'update-phone',
    session_token: params.sessionToken,
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    phone_e164: params.phoneE164,
    consents: params.consents,
    locale: params.locale || 'pt-BR',
    platform: params.platform,
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}

export async function saveShopperEmailAsync(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email?: string | null;
  phoneE164?: string | null;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  const cleanEmail = typeof params.email === 'string' ? params.email.trim() : '';
  return postShopperAccount<{
    ok: boolean;
    status: string;
    email_masked?: string;
    phone_masked?: string;
    message?: string;
  }>({
    action: 'save-email',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(params.phoneE164 ? { phone_e164: params.phoneE164 } : {}),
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

export interface GooglePromptMomentNotification {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getDismissedReason?: () => string;
}

export interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    nonce?: string;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: GooglePromptMomentNotification) => void) => void;
  cancel?: () => void;
}

export const GOOGLE_GSI_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

let googleGsiLoadPromise: Promise<GoogleAccountsIdApi | null> | null = null;

function getWindowGoogleAccountsId(): GoogleAccountsIdApi | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { google?: { accounts?: { id?: GoogleAccountsIdApi } } }).google;
  const api = g?.accounts?.id;
  if (api && typeof api.initialize === 'function' && typeof api.prompt === 'function') {
    return api;
  }
  return null;
}

export function resetGoogleIdentityLoaderForTests(): void {
  googleGsiLoadPromise = null;
}

export function loadGoogleIdentityScript(timeoutMs = 5000): Promise<GoogleAccountsIdApi | null> {
  const existing = getWindowGoogleAccountsId();
  if (existing) return Promise.resolve(existing);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (googleGsiLoadPromise) return googleGsiLoadPromise;

  googleGsiLoadPromise = new Promise<GoogleAccountsIdApi | null>((resolve) => {
    let done = false;
    const finish = (api: GoogleAccountsIdApi | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (!api) googleGsiLoadPromise = null;
      resolve(api);
    };

    const timer = window.setTimeout(() => finish(getWindowGoogleAccountsId()), timeoutMs);

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GSI_SCRIPT_URL}"]`,
    );
    if (existingScript) {
      existingScript.addEventListener('load', () => finish(getWindowGoogleAccountsId()), { once: true });
      existingScript.addEventListener('error', () => finish(null), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GOOGLE_GSI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => finish(getWindowGoogleAccountsId());
    script.onerror = () => finish(null);
    (document.head || document.documentElement).appendChild(script);
  });

  return googleGsiLoadPromise;
}

export async function generateGoogleIdTokenNonce(): Promise<{
  rawNonce: string | null;
  hashedNonce: string | null;
}> {
  try {
    if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
      return { rawNonce: null, hashedNonce: null };
    }
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    if (!crypto.subtle?.digest || typeof TextEncoder === 'undefined') {
      return { rawNonce: null, hashedNonce: null };
    }
    const encoded = new TextEncoder().encode(rawNonce);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const hashedNonce = Array.from(new Uint8Array(hashBuffer), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    return { rawNonce, hashedNonce };
  } catch {
    return { rawNonce: null, hashedNonce: null };
  }
}

export async function exchangeGoogleIdToken(params: {
  idToken: string;
  nonce?: string | null;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  locale?: string;
  consents: ShopperConsentInput[];
  phoneE164?: string | null;
  tryonSessionId?: string | null;
}) {
  return postShopperAccount<{
    ok: boolean;
    status?: string;
    session_token?: string;
    expires_at?: string;
    shopper?: ShopperSessionSummary;
  }>({
    action: 'oauth-id-token',
    id_token: params.idToken,
    ...(params.nonce ? { nonce: params.nonce } : {}),
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    platform: params.platform,
    locale: params.locale || 'pt-BR',
    consents: params.consents,
    ...(params.phoneE164 ? { phone_e164: params.phoneE164 } : {}),
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}

export async function attemptGoogleFedCmSignIn(params: {
  googleClientId: string | null | undefined;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  locale?: string;
  consents: ShopperConsentInput[];
  phoneE164?: string | null;
  tryonSessionId?: string | null;
  onVerified: (shopper: ShopperSessionSummary, opaqueToken: string) => void;
  onFallbackPopup: () => void;
  onCancelled?: () => void;
  onError?: (errorCode: string) => void;
  loadGsi?: () => Promise<GoogleAccountsIdApi | null>;
}): Promise<'prompted' | 'fallback'> {
  const clientId = String(params.googleClientId || '').trim();
  if (!clientId) {
    params.onFallbackPopup();
    return 'fallback';
  }

  const gsiApi = await (params.loadGsi ? params.loadGsi() : loadGoogleIdentityScript());
  if (!gsiApi) {
    params.onFallbackPopup();
    return 'fallback';
  }

  const { rawNonce, hashedNonce } = await generateGoogleIdTokenNonce();
  let settled = false;

  try {
    gsiApi.initialize({
      client_id: clientId,
      ...(hashedNonce ? { nonce: hashedNonce } : {}),
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      callback: (response) => {
        if (settled) return;
        settled = true;
        const credential = String(response?.credential || '').trim();
        if (!credential) {
          params.onFallbackPopup();
          return;
        }
        void exchangeGoogleIdToken({
          idToken: credential,
          nonce: rawNonce,
          shopDomain: params.shopDomain,
          publicId: params.publicId,
          deviceId: params.deviceId,
          platform: params.platform,
          locale: params.locale,
          consents: params.consents,
          tryonSessionId: params.tryonSessionId,
        }).then((res) => {
          const token = res.data?.session_token;
          const shopper = res.data?.shopper;
          if (res.ok && isOpaqueShopperToken(token) && shopper) {
            writeOpaqueShopperToken(token);
            params.onVerified(shopper, token);
          } else {
            params.onError?.(res.errorCode || 'oauth_id_token_failed');
          }
        });
      },
    });

    gsiApi.prompt((notification) => {
      if (settled) return;
      const notDisplayed =
        typeof notification?.isNotDisplayed === 'function' && notification.isNotDisplayed();
      const skipped =
        typeof notification?.isSkippedMoment === 'function' && notification.isSkippedMoment();
      if (notDisplayed || skipped) {
        settled = true;
        params.onFallbackPopup();
        return;
      }
      const dismissed =
        typeof notification?.isDismissedMoment === 'function' && notification.isDismissedMoment();
      if (dismissed) {
        const reason =
          typeof notification?.getDismissedReason === 'function'
            ? notification.getDismissedReason()
            : '';
        if (reason !== 'credential_returned') {
          settled = true;
          params.onCancelled?.();
        }
      }
    });

    return 'prompted';
  } catch {
    if (!settled) {
      settled = true;
      params.onFallbackPopup();
    }
    return 'fallback';
  }
}
