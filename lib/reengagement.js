import {
  ALLOWED_WINDOW_HOURS,
  ALLOWED_WINDOW_MINUTES,
  normalizeAbandonmentWindowMinutes,
  toLegacyAbandonmentWindowHours,
  DEFAULT_REENGAGEMENT_SETTINGS,
  normalizeEmail,
  normalizePhoneE164,
  buildWhatsAppManualUrl,
  renderReengagementTemplate,
  evaluateReengagementEligibility,
  deriveLatestConsentStatus,
  isContactUnsubscribed,
  deduplicateReengagementItems,
  resolveAutoDispatchAllowlist,
  isPhoneAllowedByAutoAllowlist,
} from "./reengagement-utils.js";
import {
  decryptPiiNode,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from "./reengagement-crypto.js";
import { sendZohoMail, isZohoMailConfigured } from "./zoho-mail.js";
import { syncAbandonedTryonsForShop } from "./reengagement-sync.js";
import {
  DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
  DEFAULT_RECOVERY_TEMPLATE_NAME,
  buildRecoveryTemplateComponents,
  loadStoreWhatsappStatus,
  sendMetaRecoveryTemplate,
} from "./meta-whatsapp-recovery.js";

function normalizeStoreKey(raw) {
  return String(raw || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

function serviceConfig() {
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return { url, key };
}

async function sb(path, { method = "GET", body, prefer, fetchImpl = fetch } = {}) {
  const { url, key } = serviceConfig();
  if (!url || !key) {
    const error = new Error("supabase_service_missing");
    error.code = "supabase_service_missing";
    throw error;
  }
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  return fetchImpl(`${url}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function readBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toSettingsView(row) {
  if (!row) return { ...DEFAULT_REENGAGEMENT_SETTINGS, whatsappAutoEnabled: false };
  const windowMinutes = normalizeAbandonmentWindowMinutes(
    row.abandonment_window_minutes,
    row.abandonment_window_hours,
  );
  const windowHours = ALLOWED_WINDOW_HOURS.includes(Number(row.abandonment_window_hours))
    ? Number(row.abandonment_window_hours)
    : toLegacyAbandonmentWindowHours(windowMinutes);
  return {
    enabled: Boolean(row.enabled),
    whatsappAutoEnabled: Boolean(row.whatsapp_auto_enabled ?? false),
    captureEmailEnabled: row.capture_email_enabled !== false,
    captureWhatsappEnabled: row.capture_whatsapp_enabled !== false,
    abandonmentWindowHours: windowHours,
    abandonmentWindowMinutes: windowMinutes,
    couponCode: String(row.coupon_code || ""),
    emailSubject: String(row.email_subject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject),
    emailMessage: String(row.email_message || DEFAULT_REENGAGEMENT_SETTINGS.emailMessage),
    whatsappMessage: String(row.whatsapp_message || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage),
    maxPer7d: Math.min(3, Math.max(1, Number(row.max_per_7d ?? 1))),
    maxPer30d: Math.min(10, Math.max(1, Number(row.max_per_30d ?? 3))),
  };
}

export { parseAutoAllowlist, isPhoneAllowedByAutoAllowlist, resolveAutoDispatchAllowlist } from "./reengagement-utils.js";

export async function getReengagementSettings(storeKey, { fetchImpl = fetch } = {}) {
  const shop = normalizeStoreKey(storeKey);
  const res = await sb(`/rest/v1/reengagement_settings?shop_domain=eq.${encodeURIComponent(shop)}&limit=1`, {
    fetchImpl,
  });
  const body = await readBody(res);
  if (!res.ok) return { ...DEFAULT_REENGAGEMENT_SETTINGS, whatsappAutoEnabled: false };
  return toSettingsView(Array.isArray(body) ? body[0] : null);
}

export async function saveReengagementSettings(storeKey, input = {}, { fetchImpl = fetch } = {}) {
  const shop = normalizeStoreKey(storeKey);
  if (!shop) return { ok: false, error: "invalid_shop" };
  const current = await getReengagementSettings(shop, { fetchImpl });
  const merged = { ...current, ...input };

  const abandonmentWindowMinutes = normalizeAbandonmentWindowMinutes(
    input.abandonmentWindowMinutes !== undefined ? input.abandonmentWindowMinutes : merged.abandonmentWindowMinutes,
    input.abandonmentWindowHours !== undefined ? input.abandonmentWindowHours : merged.abandonmentWindowHours,
  );
  const abandonmentWindowHours = toLegacyAbandonmentWindowHours(abandonmentWindowMinutes);
  const maxPer7d = Math.min(3, Math.max(1, Number(merged.maxPer7d || 1)));
  const maxPer30d = Math.min(10, Math.max(maxPer7d, Number(merged.maxPer30d || 3)));
  const whatsappAutoEnabled = Boolean(merged.whatsappAutoEnabled);
  const enabled =
    input.enabled !== undefined
      ? Boolean(input.enabled)
      : whatsappAutoEnabled
        ? true
        : Boolean(merged.enabled);

  const row = {
    shop_domain: shop,
    enabled,
    whatsapp_auto_enabled: whatsappAutoEnabled,
    capture_email_enabled:
      input.captureEmailEnabled !== undefined
        ? Boolean(input.captureEmailEnabled)
        : merged.captureEmailEnabled !== false,
    capture_whatsapp_enabled:
      input.captureWhatsappEnabled !== undefined
        ? Boolean(input.captureWhatsappEnabled)
        : merged.captureWhatsappEnabled !== false,
    abandonment_window_hours: abandonmentWindowHours,
    abandonment_window_minutes: abandonmentWindowMinutes,
    coupon_code: String(merged.couponCode || "").trim().slice(0, 64) || null,
    email_subject: String(merged.emailSubject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject).trim().slice(0, 180),
    email_message: String(merged.emailMessage || DEFAULT_REENGAGEMENT_SETTINGS.emailMessage).trim().slice(0, 2000),
    whatsapp_message: String(merged.whatsappMessage || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage).trim().slice(0, 1000),
    max_per_7d: maxPer7d,
    max_per_30d: maxPer30d,
    updated_at: new Date().toISOString(),
  };

  let response = await sb(`/rest/v1/reengagement_settings?on_conflict=shop_domain`, {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    body: row,
    fetchImpl,
  });
  if (!response.ok) {
    const firstBody = await readBody(response.clone ? response.clone() : response);
    const errText = typeof firstBody === "string" ? firstBody : JSON.stringify(firstBody || "");
    if (
      errText.includes("whatsapp_auto_enabled") ||
      errText.includes("abandonment_window_minutes") ||
      errText.includes("capture_email_enabled") ||
      errText.includes("capture_whatsapp_enabled")
    ) {
      const {
        whatsapp_auto_enabled: _dropAuto,
        abandonment_window_minutes: _dropMins,
        capture_email_enabled: _dropCapEmail,
        capture_whatsapp_enabled: _dropCapWa,
        ...fallbackRow
      } = row;
      response = await sb(`/rest/v1/reengagement_settings?on_conflict=shop_domain`, {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: fallbackRow,
        fetchImpl,
      });
    }
  }
  const body = await readBody(response);
  if (!response.ok) {
    const detail = (typeof body === "string" ? body : JSON.stringify(body || "")).slice(0, 300);
    console.error("[reengagement] saveReengagementSettings failed:", response.status, detail);
    return { ok: false, error: "save_failed", detail };
  }
  return { ok: true, settings: toSettingsView(Array.isArray(body) ? body[0] : row) };
}

export async function getReengagementAdminState(storeKey, { periodDays = 30, status = "all" } = {}) {
  const shop = normalizeStoreKey(storeKey);
  const settings = await getReengagementSettings(shop);
  await syncAbandonedTryonsForShop(shop, {
    windowMinutes: settings.abandonmentWindowMinutes,
  }).catch(() => {});

  const filters = [`shop_domain=eq.${encodeURIComponent(shop)}`];
  if (periodDays !== "all") {
    const days = Math.max(1, Math.min(365, Number(periodDays) || 30));
    filters.push(`tryon_at=gte.${encodeURIComponent(new Date(Date.now() - days * 86400 * 1000).toISOString())}`);
  }
  if (status && status !== "all") {
    filters.push(`status=eq.${encodeURIComponent(status)}`);
  }

  const abRes = await sb(`/rest/v1/abandoned_tryons?${filters.join("&")}&order=tryon_at.desc&limit=200`);
  const abBody = abRes.ok ? (await readBody(abRes)) || [] : [];
  const rows = Array.isArray(abBody) ? abBody : [];

  const shopperIds = [...new Set(rows.map((r) => r.shopper_id).filter(Boolean))];
  const since30dIso = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const since7dIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();

  const [consentRes, sendRes, unsubRes, whatsappRaw] = await Promise.all([
    shopperIds.length
      ? sb(
          `/rest/v1/shopper_consents?shopper_id=in.(${shopperIds.map(encodeURIComponent).join(",")})&scope=in.(merchant_reengagement_email,merchant_reengagement_whatsapp)&select=shopper_id,scope,status,shop_domain,created_at&order=created_at.asc`,
        )
      : Promise.resolve({ ok: true, text: async () => "[]" }),
    sb(
      `/rest/v1/reengagement_sends?shop_domain=eq.${encodeURIComponent(shop)}&sent_at=gte.${encodeURIComponent(since30dIso)}&select=id,abandoned_tryon_id,shopper_id,channel,mode,template,status,error_detail,provider_message_id,sent_at,sent_by&order=sent_at.desc&limit=500`,
    ),
    sb(
      `/rest/v1/reengagement_unsubscribes?or=(scope.eq.global,shop_domain.eq.${encodeURIComponent(shop)})&select=shopper_id,contact_email_hash,contact_phone_hash,channel,scope,shop_domain`,
    ),
    loadStoreWhatsappStatus({ sb, readBody, storePlatform: "nuvemshop", storeKey: shop }),
  ]);

  const consentRows = consentRes.ok ? (await readBody(consentRes)) || [] : [];
  const sendRows = sendRes.ok ? (await readBody(sendRes)) || [] : [];
  const unsubRows = unsubRes.ok ? (await readBody(unsubRes)) || [] : [];

  const emailItems = [];
  const whatsappItems = [];
  for (const row of rows) {
    const rowSendsAll = sendRows.filter((s) => s.abandoned_tryon_id === row.id);
    const shopperSends30dAll = row.shopper_id
      ? sendRows.filter((s) => s.shopper_id === row.shopper_id && s.status !== "failed")
      : rowSendsAll.filter((s) => s.status !== "failed");
    const shopperSends7dAll = shopperSends30dAll.filter((s) => String(s.sent_at || "") >= since7dIso);

    if (row.email_masked) {
      const hasEmailOptIn = row.shopper_id
        ? deriveLatestConsentStatus(consentRows, row.shopper_id, "merchant_reengagement_email", shop)
        : false;
      const emailUnsub = isContactUnsubscribed(unsubRows, {
        shopperId: row.shopper_id,
        emailHash: row.contact_email_hash,
        phoneHash: null,
        shopDomain: shop,
        channel: "email",
      });
      const evalEmail = evaluateReengagementEligibility({
        status: row.status,
        channel: "email",
        hasContact: true,
        hasOptIn: hasEmailOptIn,
        isUnsubscribed: emailUnsub,
        sendsForAbandonment: rowSendsAll,
        sendsLast7d: shopperSends7dAll.filter((s) => s.channel === "email").length,
        sendsLast30d: shopperSends30dAll.filter((s) => s.channel === "email").length,
        settings,
      });
      const latestEmailSend = rowSendsAll.find((s) => s.channel === "email") || null;
      emailItems.push({
        id: row.id,
        contactKey: row.contact_email_hash || row.email_masked,
        contactMasked: row.email_masked,
        productTitle: row.product_title || row.product_handle || row.product_id || "—",
        productUrl: row.product_url || "",
        recommendedSize: row.recommended_size || "—",
        tryonAt: row.tryon_at,
        status: emailUnsub ? "unsubscribed" : row.status,
        hasOptIn: hasEmailOptIn,
        isUnsubscribed: emailUnsub,
        lastSentAt: evalEmail.alreadySentAt,
        deliveryStatus: latestEmailSend?.status || null,
        lastDeliveryStatus: latestEmailSend?.status || null,
        lastEmailStatus: latestEmailSend?.status || null,
        lastEmailError: latestEmailSend?.error_detail || null,
        eligible: evalEmail.eligible,
        canResendWithConfirm: evalEmail.canResendWithConfirm,
        blockReason: evalEmail.reason,
      });
    }

    if (!row.phone_masked) continue;
    const rowSends = sendRows.filter((s) => s.abandoned_tryon_id === row.id);
    const shopperSends30d = row.shopper_id
      ? sendRows.filter((s) => s.shopper_id === row.shopper_id && s.status !== "failed")
      : rowSends.filter((s) => s.status !== "failed");
    const shopperSends7d = shopperSends30d.filter((s) => String(s.sent_at || "") >= since7dIso);

    const hasOptIn = row.shopper_id
      ? deriveLatestConsentStatus(consentRows, row.shopper_id, "merchant_reengagement_whatsapp", shop)
      : false;
    const unsub = isContactUnsubscribed(unsubRows, {
      shopperId: row.shopper_id,
      emailHash: null,
      phoneHash: row.contact_phone_hash,
      shopDomain: shop,
      channel: "whatsapp",
    });
    const evalResult = evaluateReengagementEligibility({
      status: row.status,
      channel: "whatsapp",
      hasContact: true,
      hasOptIn,
      isUnsubscribed: unsub,
      sendsForAbandonment: rowSends,
      sendsLast7d: shopperSends7d.filter((s) => s.channel === "whatsapp").length,
      sendsLast30d: shopperSends30d.filter((s) => s.channel === "whatsapp").length,
      settings,
    });
    const latestWaSend = rowSends.find((s) => s.channel === "whatsapp") || null;

    whatsappItems.push({
      id: row.id,
      contactKey: row.contact_phone_hash || row.phone_masked,
      contactMasked: row.phone_masked,
      productTitle: row.product_title || row.product_handle || row.product_id || "—",
      productUrl: row.product_url || "",
      recommendedSize: row.recommended_size || "—",
      tryonAt: row.tryon_at,
      status: unsub ? "unsubscribed" : row.status,
      hasOptIn,
      isUnsubscribed: unsub,
      lastSentAt: evalResult.alreadySentAt,
      deliveryStatus: latestWaSend?.status || null,
      lastDeliveryStatus: latestWaSend?.status || null,
      lastWhatsappStatus: latestWaSend?.status || null,
      lastWhatsappMode: latestWaSend?.mode || null,
      lastWhatsappDeliveryMode: latestWaSend
        ? latestWaSend.template === "wa_me_manual"
          ? "manual"
          : "meta"
        : null,
      lastWhatsappSentAt: latestWaSend?.sent_at || null,
      lastWhatsappError: latestWaSend?.error_detail || null,
      providerMessageId: latestWaSend?.provider_message_id || null,
      eligible: evalResult.eligible,
      canResendWithConfirm: evalResult.canResendWithConfirm,
      blockReason: evalResult.reason,
    });
  }

  const dedupedEmail = deduplicateReengagementItems(emailItems);
  const dedupedWhatsapp = deduplicateReengagementItems(whatsappItems);
  const { accessTokenEncrypted: _omit, ...whatsappStatus } = whatsappRaw;

  return {
    ok: true,
    settings,
    emailConfigured: isZohoMailConfigured(),
    whatsapp: whatsappStatus,
    emailItems: dedupedEmail,
    whatsappItems: dedupedWhatsapp,
    items: dedupedWhatsapp,
    counts: {
      email: dedupedEmail.length,
      whatsapp: dedupedWhatsapp.length,
      recovered: [...dedupedEmail, ...dedupedWhatsapp].filter((item) => item.status === "recovered")
        .length,
      sent:
        dedupedEmail.filter((i) => Boolean(i.lastSentAt)).length +
        dedupedWhatsapp.filter((i) => Boolean(i.lastSentAt)).length,
    },
  };
}

export { verifyUnsubscribeToken };

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendManualReengagement({
  storeKey,
  abandonedTryonId,
  channel = "whatsapp",
  deliveryMode = "manual",
  subject = "",
  message = "",
  couponCode = "",
  confirmResend = false,
  sentBy = "merchant",
  mode = "manual",
  appUrl = "",
  dryRun = false,
  allowlist = null,
  fetchImpl = fetch,
  sendMailImpl = sendZohoMail,
}) {
  const shop = normalizeStoreKey(storeKey);
  const normalizedChannel = String(channel || "whatsapp").trim().toLowerCase();
  if (!abandonedTryonId || (normalizedChannel !== "email" && normalizedChannel !== "whatsapp")) {
    return { ok: false, error: "invalid_request" };
  }
  const sbCall = (path, opts = {}) => sb(path, { ...opts, fetchImpl });

  const rowRes = await sbCall(
    `/rest/v1/abandoned_tryons?id=eq.${encodeURIComponent(abandonedTryonId)}&shop_domain=eq.${encodeURIComponent(shop)}&limit=1`,
  );
  const rowBody = await readBody(rowRes);
  const row = Array.isArray(rowBody) ? rowBody[0] : null;
  if (!row) return { ok: false, error: "not_found" };

  const settings = await getReengagementSettings(shop, { fetchImpl });

  let shopper = null;
  if (row.shopper_id) {
    const shRes = await sbCall(
      `/rest/v1/shoppers?id=eq.${encodeURIComponent(row.shopper_id)}&deleted_at=is.null&select=id,email,phone_e164_encrypted,phone_masked&limit=1`,
    );
    const shBody = await readBody(shRes);
    shopper = Array.isArray(shBody) ? shBody[0] || null : null;
  }

  const targetEmail = normalizeEmail(shopper?.email);
  const targetPhone = shopper?.phone_e164_encrypted
    ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
    : "";
  const hasContact = normalizedChannel === "email" ? Boolean(targetEmail) : Boolean(targetPhone);

  if (mode === "auto") {
    const gate = resolveAutoDispatchAllowlist(allowlist, process.env);
    if (
      gate.mode === "closed" ||
      (gate.mode === "allowlist" && !isPhoneAllowedByAutoAllowlist(targetPhone, gate.phones))
    ) {
      const reason = gate.mode === "closed" ? "allowlist_empty_closed" : "allowlist_skipped";
      console.info(
        gate.mode === "closed"
          ? "[reengagement:auto] skipped: allowlist_empty_closed"
          : "[reengagement:auto] skipped by allowlist",
        {
          reason,
          shop,
          abandonedTryonId: row.id,
          phoneMasked: row.phone_masked || null,
        },
      );
      return { ok: false, error: reason, skipped: true };
    }
  }

  const consentScope =
    normalizedChannel === "email" ? "merchant_reengagement_email" : "merchant_reengagement_whatsapp";
  let hasOptIn = false;
  if (row.shopper_id) {
    const cRes = await sbCall(
      `/rest/v1/shopper_consents?shopper_id=eq.${encodeURIComponent(row.shopper_id)}&scope=eq.${encodeURIComponent(consentScope)}&select=shopper_id,scope,status,shop_domain,created_at&order=created_at.asc`,
    );
    const cBody = cRes.ok ? (await readBody(cRes)) || [] : [];
    hasOptIn = deriveLatestConsentStatus(cBody, row.shopper_id, consentScope, shop);
  }

  const uRes = await sbCall(
    `/rest/v1/reengagement_unsubscribes?or=(scope.eq.global,shop_domain.eq.${encodeURIComponent(shop)})&select=shopper_id,contact_email_hash,contact_phone_hash,channel,scope,shop_domain`,
  );
  const uBody = uRes.ok ? (await readBody(uRes)) || [] : [];
  let unsubscribed = isContactUnsubscribed(uBody, {
    shopperId: row.shopper_id,
    emailHash: row.contact_email_hash,
    phoneHash: row.contact_phone_hash,
    shopDomain: shop,
    channel: normalizedChannel,
  });

  if (!unsubscribed && normalizedChannel === "whatsapp" && row.shopper_id) {
    const pRes = await sbCall(
      `/rest/v1/shopper_shop_profiles?shop_domain=eq.${encodeURIComponent(shop)}&shopper_id=eq.${encodeURIComponent(row.shopper_id)}&select=id,marketing_whatsapp_revoked_at,consent_revoked_at&limit=5`,
    );
    const pBody = pRes.ok ? (await readBody(pRes)) || [] : [];
    if (
      Array.isArray(pBody) &&
      pBody.some((p) => Boolean(p?.marketing_whatsapp_revoked_at || p?.consent_revoked_at))
    ) {
      unsubscribed = true;
    }
  }

  const since30dIso = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const since7dIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const sFilter = row.shopper_id
    ? `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.${encodeURIComponent(normalizedChannel)}&or=(abandoned_tryon_id.eq.${encodeURIComponent(row.id)},and(shopper_id.eq.${encodeURIComponent(row.shopper_id)},sent_at.gte.${encodeURIComponent(since30dIso)}))`
    : `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.${encodeURIComponent(normalizedChannel)}&abandoned_tryon_id=eq.${encodeURIComponent(row.id)}`;
  const sRes = await sbCall(`/rest/v1/reengagement_sends?${sFilter}&select=id,abandoned_tryon_id,channel,mode,status,sent_at`);
  const sBody = sRes.ok ? (await readBody(sRes)) || [] : [];
  const nonFailed = Array.isArray(sBody) ? sBody.filter((s) => s.status !== "failed") : [];
  const successful30d = nonFailed.filter((s) => String(s.sent_at || "") >= since30dIso);
  const successful7d = successful30d.filter((s) => String(s.sent_at || "") >= since7dIso);
  const sendsForAbandonment = Array.isArray(sBody) ? sBody.filter((s) => s.abandoned_tryon_id === row.id) : [];

  const sendModeCheck = mode === "auto" ? "auto" : "manual";
  const check = evaluateReengagementEligibility({
    status: row.status,
    channel: normalizedChannel,
    hasContact,
    hasOptIn,
    isUnsubscribed: unsubscribed,
    sendsForAbandonment,
    sendsLast7d: successful7d.length,
    sendsLast30d: successful30d.length,
    settings,
    confirmResend: sendModeCheck === "auto" ? false : Boolean(confirmResend),
  });
  if (!check.eligible) return { ok: false, error: check.reason || "not_eligible" };

  const normalizedDeliveryMode = String(deliveryMode || "manual").trim().toLowerCase() === "meta" ? "meta" : "manual";
  const sendMode = mode === "auto" ? "auto" : "manual";
  const effectiveCoupon = String(couponCode || settings.couponCode || "").trim().slice(0, 64);

  const defaultTemplate =
    normalizedChannel === "email"
      ? settings.emailBody || DEFAULT_REENGAGEMENT_SETTINGS.emailBody
      : settings.whatsappMessage || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage;
  const finalMessage = String(
    message ||
      renderReengagementTemplate(defaultTemplate, {
        productTitle: row.product_title,
        recommendedSize: row.recommended_size,
        productUrl: row.product_url,
        couponCode: effectiveCoupon,
      }),
  ).trim();
  if (!finalMessage && !(normalizedChannel === "whatsapp" && normalizedDeliveryMode === "meta")) {
    return { ok: false, error: "empty_message" };
  }

  const baseAppUrl = String(appUrl || process.env.APP_URL || "").replace(/\/$/, "");
  let shopUnsubToken = "";
  let globalUnsubToken = "";
  try {
    shopUnsubToken = createUnsubscribeToken({
      shopperId: row.shopper_id || null,
      emailHash: row.contact_email_hash || null,
      phoneHash: row.contact_phone_hash || null,
      channel: normalizedChannel,
      scope: "shop",
      shopDomain: shop,
    });
    globalUnsubToken = createUnsubscribeToken({
      shopperId: row.shopper_id || null,
      emailHash: row.contact_email_hash || null,
      phoneHash: row.contact_phone_hash || null,
      channel: "all",
      scope: "global",
      shopDomain: null,
    });
  } catch (_error) {
    return { ok: false, error: "reengagement_hash_secret_missing" };
  }
  const shopUnsubUrl = baseAppUrl
    ? `${baseAppUrl}/reengagement/unsubscribe?token=${encodeURIComponent(shopUnsubToken)}`
    : "";
  const globalUnsubUrl = baseAppUrl
    ? `${baseAppUrl}/reengagement/unsubscribe?token=${encodeURIComponent(globalUnsubToken)}`
    : "";

  if (normalizedChannel === "email") {
    const finalSubject = String(subject || settings.emailSubject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject)
      .trim()
      .slice(0, 180);
    const footerText = shopUnsubUrl
      ? `\n\n---\nEnviado por ${shop} via Omafit.\nCancelar recebimento desta loja: ${shopUnsubUrl}\nCancelar todos os avisos Omafit: ${globalUnsubUrl}`
      : `\n\n---\nEnviado por ${shop} via Omafit.`;
    const htmlFooter = shopUnsubUrl
      ? `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0" /><p style="font-size:12px;color:#6b7280">Enviado por ${escapeHtml(shop)} via Omafit. <a href="${escapeHtml(shopUnsubUrl)}">Cancelar recebimento desta loja</a> · <a href="${escapeHtml(globalUnsubUrl)}">Descadastrar de todas as lojas</a></p>`
      : `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0" /><p style="font-size:12px;color:#6b7280">Enviado por ${escapeHtml(shop)} via Omafit.</p>`;
    const htmlBody = `<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;line-height:1.5;color:#111827"><p>${escapeHtml(finalMessage).replace(/\n/g, "<br/>")}</p>${htmlFooter}</div>`;
    const headers = shopUnsubUrl
      ? {
          "List-Unsubscribe": `<${shopUnsubUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
      : undefined;

    try {
      const sent = await sendMailImpl({
        to: targetEmail,
        subject: finalSubject,
        text: `${finalMessage}${footerText}`,
        html: htmlBody,
        headers,
        fetchImpl,
      });

      await sb(`/rest/v1/reengagement_sends`, {
        method: "POST",
        body: {
          shop_domain: shop,
          abandoned_tryon_id: row.id,
          shopper_id: row.shopper_id || null,
          channel: "email",
          mode: "manual",
          template: "manual_email",
          message_preview: finalMessage.slice(0, 500),
          coupon_code: effectiveCoupon || null,
          status: "sent",
          provider_message_id: sent?.messageId || null,
          sent_by: String(sentBy || "merchant").slice(0, 120),
          sent_at: new Date().toISOString(),
        },
      });
      return { ok: true, channel: "email", messageId: sent?.messageId || null };
    } catch (err) {
      const detail = String(err?.message || "email_send_failed").slice(0, 300);
      await sb(`/rest/v1/reengagement_sends`, {
        method: "POST",
        body: {
          shop_domain: shop,
          abandoned_tryon_id: row.id,
          shopper_id: row.shopper_id || null,
          channel: "email",
          mode: "manual",
          template: "manual_email",
          message_preview: finalMessage.slice(0, 500),
          coupon_code: effectiveCoupon || null,
          status: "failed",
          error_detail: detail,
          sent_by: String(sentBy || "merchant").slice(0, 120),
          sent_at: new Date().toISOString(),
        },
      }).catch(() => {});
      return { ok: false, channel: "email", error: "email_send_failed", detail };
    }
  }

  if (normalizedDeliveryMode === "meta") {
    const waConn = await loadStoreWhatsappStatus({
      sb: sbCall,
      readBody,
      storePlatform: "nuvemshop",
      storeKey: shop,
    });
    if (!waConn.connected || !waConn.phoneNumberId || !waConn.accessTokenEncrypted) {
      return { ok: false, error: "whatsapp_not_connected" };
    }
    if (waConn.templateStatus !== "APPROVED") {
      return { ok: false, error: "template_not_approved", templateStatus: waConn.templateStatus };
    }
    const decryptedToken = decryptPiiNode(waConn.accessTokenEncrypted);
    if (!decryptedToken) return { ok: false, error: "whatsapp_token_unavailable" };

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        wouldSend: true,
        channel: "whatsapp",
        deliveryMode: "meta",
        shopDomain: shop,
        abandonedTryonId: row.id,
        shopperId: row.shopper_id || null,
        phoneMasked: row.phone_masked || null,
        productTitle: row.product_title || "",
        tryonAt: row.tryon_at || null,
      };
    }

    const components = buildRecoveryTemplateComponents({
      productTitle: row.product_title,
      recommendedSize: row.recommended_size,
      couponCode: effectiveCoupon,
      productUrl: row.product_url,
      productHandle: row.product_handle,
    });

    const effectiveSentBy = String(sentBy || (sendMode === "auto" ? "auto_cron" : "merchant")).slice(0, 120);
    let claimId = null;
    if (sendMode === "auto") {
      const claimRes = await sbCall(`/rest/v1/reengagement_sends`, {
        method: "POST",
        prefer: "return=representation",
        body: {
          shop_domain: shop,
          abandoned_tryon_id: row.id,
          shopper_id: row.shopper_id || null,
          channel: "whatsapp",
          mode: "auto",
          template: DEFAULT_RECOVERY_TEMPLATE_NAME,
          message_preview: finalMessage.slice(0, 500),
          coupon_code: effectiveCoupon || null,
          status: "pending",
          sent_by: effectiveSentBy,
          sent_at: new Date().toISOString(),
        },
      });
      const claimBody = await readBody(claimRes);
      if (!claimRes.ok) {
        const errText = typeof claimBody === "string" ? claimBody : JSON.stringify(claimBody || "");
        if (claimRes.status === 409 || errText.includes("23505") || errText.toLowerCase().includes("duplicate")) {
          return { ok: false, error: "already_claimed", skipped: true };
        }
        console.error("[reengagement:auto] claim insert failed:", claimRes.status, errText.slice(0, 300));
        return { ok: false, error: "claim_failed", detail: errText.slice(0, 300) };
      }
      claimId = Array.isArray(claimBody) ? claimBody[0]?.id || null : claimBody?.id || null;
    }

    const metaRes = await sendMetaRecoveryTemplate({
      phoneNumberId: waConn.phoneNumberId,
      accessToken: decryptedToken,
      toE164: targetPhone,
      templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
      languageCode: DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
      components,
      fetchImpl,
    });

    const nowIso = new Date().toISOString();
    if (!metaRes.ok) {
      const errDetail = String(metaRes.detail || metaRes.error || "meta_send_failed").slice(0, 300);
      if (claimId) {
        await sbCall(`/rest/v1/reengagement_sends?id=eq.${encodeURIComponent(claimId)}`, {
          method: "PATCH",
          body: { status: "failed", error_detail: errDetail, sent_at: nowIso },
        }).catch(() => {});
      } else {
        await sbCall(`/rest/v1/reengagement_sends`, {
          method: "POST",
          body: {
            shop_domain: shop,
            abandoned_tryon_id: row.id,
            shopper_id: row.shopper_id || null,
            channel: "whatsapp",
            mode: sendMode,
            template: DEFAULT_RECOVERY_TEMPLATE_NAME,
            message_preview: finalMessage.slice(0, 500),
            coupon_code: effectiveCoupon || null,
            status: "failed",
            error_detail: errDetail,
            sent_by: effectiveSentBy,
            sent_at: nowIso,
          },
        }).catch(() => {});
      }
      return {
        ok: false,
        channel: "whatsapp",
        deliveryMode: "meta",
        error: metaRes.error || "meta_send_failed",
        detail: metaRes.detail || "",
      };
    }

    const logRes = claimId
      ? await sbCall(`/rest/v1/reengagement_sends?id=eq.${encodeURIComponent(claimId)}`, {
          method: "PATCH",
          prefer: "return=representation",
          body: { status: "sent", provider_message_id: metaRes.wamid, sent_at: nowIso },
        })
      : await sbCall(`/rest/v1/reengagement_sends`, {
          method: "POST",
          prefer: "return=representation",
          body: {
            shop_domain: shop,
            abandoned_tryon_id: row.id,
            shopper_id: row.shopper_id || null,
            channel: "whatsapp",
            mode: sendMode,
            template: DEFAULT_RECOVERY_TEMPLATE_NAME,
            message_preview: finalMessage.slice(0, 500),
            coupon_code: effectiveCoupon || null,
            status: "sent",
            provider_message_id: metaRes.wamid,
            sent_by: effectiveSentBy,
            sent_at: nowIso,
          },
        });
    if (!logRes.ok) return { ok: false, error: "log_failed", wamid: metaRes.wamid };
    return { ok: true, channel: "whatsapp", deliveryMode: "meta", wamid: metaRes.wamid, status: "sent" };
  }

  // Manual wa.me mode (always preserved)
  const waText = shopUnsubUrl
    ? `${finalMessage}\n\nPara não receber mensagens, responda SAIR ou acesse: ${shopUnsubUrl}`
    : `${finalMessage}\n\nPara não receber mensagens, responda SAIR.`;
  const waUrl = buildWhatsAppManualUrl(targetPhone, waText);
  if (!waUrl) return { ok: false, error: "missing_contact" };

  const logRes = await sb(`/rest/v1/reengagement_sends`, {
    method: "POST",
    prefer: "return=representation",
    body: {
      shop_domain: shop,
      abandoned_tryon_id: row.id,
      shopper_id: row.shopper_id || null,
      channel: "whatsapp",
      mode: "manual",
      template: "wa_me_manual",
      message_preview: finalMessage.slice(0, 500),
      coupon_code: effectiveCoupon || null,
      status: "sent",
      sent_by: String(sentBy || "merchant").slice(0, 120),
      sent_at: new Date().toISOString(),
    },
  });
  if (!logRes.ok) return { ok: false, error: "log_failed" };
  return { ok: true, channel: "whatsapp", deliveryMode: "manual", waUrl };
}

export async function sendWhatsappReengagement(args) {
  return sendManualReengagement({ ...args, channel: "whatsapp" });
}

export async function recordReengagementUnsubscribe({
  shopperId = null,
  emailHash = null,
  phoneHash = null,
  channel = "all",
  scope = "shop",
  shopDomain = null,
  source = "one_click",
}) {
  const normalizedScope = scope === "global" ? "global" : "shop";
  const normalizedShop = normalizedScope === "shop" ? normalizeStoreKey(shopDomain) : null;
  const normalizedChannel = ["email", "whatsapp", "all"].includes(channel) ? channel : "all";

  if (normalizedScope === "shop" && !normalizedShop) {
    return { ok: false, error: "missing_shop" };
  }

  const insertRes = await sb(`/rest/v1/reengagement_unsubscribes`, {
    method: "POST",
    body: {
      shopper_id: shopperId || null,
      contact_email_hash: emailHash || null,
      contact_phone_hash: phoneHash || null,
      channel: normalizedChannel,
      scope: normalizedScope,
      shop_domain: normalizedShop,
      source: String(source || "one_click").slice(0, 60),
    },
  });
  if (!insertRes.ok) {
    return { ok: false, error: "unsubscribe_failed" };
  }

  if (shopperId) {
    const scopes =
      normalizedChannel === "all"
        ? ["merchant_reengagement_email", "merchant_reengagement_whatsapp"]
        : [normalizedChannel === "email" ? "merchant_reengagement_email" : "merchant_reengagement_whatsapp"];

    await sb(`/rest/v1/shopper_consents`, {
      method: "POST",
      body: scopes.map((s) => ({
        shopper_id: shopperId,
        scope: s,
        status: "revoked",
        consent_version: "v1",
        shop_domain: normalizedShop,
        platform: "nuvemshop",
        source: `unsubscribe:${source}`,
      })),
    }).catch(() => {});
  }

  const matchClauses = [];
  if (shopperId) matchClauses.push(`shopper_id.eq.${encodeURIComponent(shopperId)}`);
  if (emailHash) matchClauses.push(`contact_email_hash.eq.${encodeURIComponent(emailHash)}`);
  if (phoneHash) matchClauses.push(`contact_phone_hash.eq.${encodeURIComponent(phoneHash)}`);

  if (matchClauses.length) {
    const shopClause = normalizedShop ? `shop_domain=eq.${encodeURIComponent(normalizedShop)}&` : "";
    await sb(
      `/rest/v1/abandoned_tryons?${shopClause}status=eq.abandoned&or=(${matchClauses.join(",")})`,
      {
        method: "PATCH",
        body: { status: "unsubscribed", updated_at: new Date().toISOString() },
      },
    ).catch(() => {});
  }

  return { ok: true, scope: normalizedScope, shopDomain: normalizedShop, channel: normalizedChannel };
}

export async function runAutoWhatsappReengagement({
  storeKey = null,
  nowMs = Date.now(),
  limitPerShop = 50,
  dryRun = false,
  allowlist = null,
  skipSync = false,
  fetchImpl = fetch,
} = {}) {
  const allowlistMode = resolveAutoDispatchAllowlist(allowlist, process.env).mode;
  const { url, key } = serviceConfig();
  if (!url || !key) return { ok: false, error: "supabase_service_missing", allowlistMode };
  const sbCall = (path, opts = {}) => sb(path, { ...opts, fetchImpl });
  const isDryRun = Boolean(dryRun);

  const filter = storeKey
    ? `shop_domain=eq.${encodeURIComponent(normalizeStoreKey(storeKey))}`
    : "shop_domain=like.nuvemshop/%&enabled=eq.true&whatsapp_auto_enabled=eq.true";
  const settingsRes = await sbCall(`/rest/v1/reengagement_settings?${filter}&limit=200`);
  const settingsRows = settingsRes.ok ? (await readBody(settingsRes)) || [] : [];
  if (!Array.isArray(settingsRows) || !settingsRows.length) {
    return {
      ok: true,
      dryRun: isDryRun,
      allowlistMode,
      shopsChecked: 0,
      attempted: 0,
      sent: 0,
      wouldSend: 0,
      skipped: 0,
      failed: 0,
      ...(isDryRun ? { candidates: [] } : {}),
    };
  }

  let shopsChecked = 0;
  let attempted = 0;
  let sent = 0;
  let wouldSend = 0;
  let skipped = 0;
  let failed = 0;
  const candidates = [];

  for (const row of settingsRows) {
    const shop = normalizeStoreKey(row.shop_domain);
    if (!shop.startsWith("nuvemshop/")) continue;
    // Safety gate: require BOTH enabled AND whatsapp_auto_enabled to be true
    if (!row.enabled || !row.whatsapp_auto_enabled) continue;
    shopsChecked += 1;

    const waConn = await loadStoreWhatsappStatus({
      sb: sbCall,
      readBody,
      storePlatform: "nuvemshop",
      storeKey: shop,
    });
    if (!waConn.connected || waConn.templateStatus !== "APPROVED") {
      skipped += 1;
      continue;
    }

    const settings = toSettingsView(row);
    if (!isDryRun && !skipSync) {
      await syncAbandonedTryonsForShop(shop, {
        windowMinutes: settings.abandonmentWindowMinutes,
      }).catch(() => {});
    }
    const cutoffIso = new Date(nowMs - settings.abandonmentWindowMinutes * 60 * 1000).toISOString();
    const minWindowIso = new Date(nowMs - 14 * 86400 * 1000).toISOString();

    const abRes = await sbCall(
      `/rest/v1/abandoned_tryons?shop_domain=eq.${encodeURIComponent(shop)}&status=eq.abandoned&phone_masked=not.is.null&tryon_at=lte.${encodeURIComponent(cutoffIso)}&tryon_at=gte.${encodeURIComponent(minWindowIso)}&order=tryon_at.asc&limit=${Math.min(100, Math.max(1, Number(limitPerShop) || 50))}`,
    );
    const abRows = abRes.ok ? (await readBody(abRes)) || [] : [];
    for (const ab of abRows) {
      attempted += 1;
      const res = await sendWhatsappReengagement({
        storeKey: shop,
        abandonedTryonId: ab.id,
        deliveryMode: "meta",
        couponCode: settings.couponCode || "",
        confirmResend: false,
        sentBy: "auto_cron",
        mode: "auto",
        dryRun: isDryRun,
        allowlist,
        fetchImpl,
      });
      if (res.ok) {
        if (isDryRun) {
          wouldSend += 1;
          candidates.push({
            shopDomain: shop,
            abandonedTryonId: ab.id,
            shopperId: res.shopperId || ab.shopper_id || null,
            phoneMasked: res.phoneMasked || ab.phone_masked || null,
            productTitle: res.productTitle || ab.product_title || "",
            tryonAt: res.tryonAt || ab.tryon_at || null,
          });
        } else {
          sent += 1;
        }
      } else if (
        res.error === "meta_send_failed" ||
        res.error === "log_failed" ||
        res.error === "claim_failed" ||
        res.error === "whatsapp_token_unavailable"
      ) {
        failed += 1;
      } else {
        skipped += 1;
      }
    }
  }

  return {
    ok: true,
    dryRun: isDryRun,
    allowlistMode,
    shopsChecked,
    attempted,
    sent,
    wouldSend,
    skipped,
    failed,
    ...(isDryRun ? { candidates } : {}),
  };
}
