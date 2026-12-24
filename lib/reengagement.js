import {
  ALLOWED_WINDOW_HOURS,
  ALLOWED_WINDOW_MINUTES,
  normalizeAbandonmentWindowMinutes,
  toLegacyAbandonmentWindowHours,
  DEFAULT_REENGAGEMENT_SETTINGS,
  normalizePhoneE164,
  buildWhatsAppManualUrl,
  renderReengagementTemplate,
  evaluateReengagementEligibility,
  deriveLatestConsentStatus,
  isContactUnsubscribed,
  deduplicateReengagementItems,
} from "./reengagement-utils.js";
import {
  decryptPiiNode,
  createUnsubscribeToken,
} from "./reengagement-crypto.js";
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

async function sb(path, { method = "GET", body, prefer } = {}) {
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
  return fetch(`${url}${path}`, {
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

export async function getReengagementSettings(storeKey) {
  const shop = normalizeStoreKey(storeKey);
  const res = await sb(`/rest/v1/reengagement_settings?shop_domain=eq.${encodeURIComponent(shop)}&limit=1`);
  const body = await readBody(res);
  if (!res.ok) return { ...DEFAULT_REENGAGEMENT_SETTINGS, whatsappAutoEnabled: false };
  return toSettingsView(Array.isArray(body) ? body[0] : null);
}

export async function saveReengagementSettings(storeKey, input = {}) {
  const shop = normalizeStoreKey(storeKey);
  const current = await getReengagementSettings(shop);
  const merged = { ...current, ...input };

  const abandonmentWindowMinutes = normalizeAbandonmentWindowMinutes(
    input.abandonmentWindowMinutes !== undefined ? input.abandonmentWindowMinutes : merged.abandonmentWindowMinutes,
    input.abandonmentWindowHours !== undefined ? input.abandonmentWindowHours : merged.abandonmentWindowHours,
  );
  const abandonmentWindowHours = toLegacyAbandonmentWindowHours(abandonmentWindowMinutes);
  const maxPer7d = Math.min(3, Math.max(1, Number(merged.maxPer7d || 1)));
  const maxPer30d = Math.min(10, Math.max(maxPer7d, Number(merged.maxPer30d || 3)));

  const row = {
    shop_domain: shop,
    enabled: Boolean(merged.enabled),
    whatsapp_auto_enabled: Boolean(merged.whatsappAutoEnabled),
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
      });
    }
  }
  const body = await readBody(response);
  if (!response.ok) return { ok: false, error: "save_failed" };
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

  const whatsappItems = [];
  for (const row of rows) {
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

  const dedupedWhatsapp = deduplicateReengagementItems(whatsappItems);
  const { accessTokenEncrypted: _omit, ...whatsappStatus } = whatsappRaw;

  return {
    ok: true,
    settings,
    whatsapp: whatsappStatus,
    whatsappItems: dedupedWhatsapp,
    items: dedupedWhatsapp,
    counts: {
      whatsapp: dedupedWhatsapp.length,
      recovered: dedupedWhatsapp.filter((i) => i.status === "recovered").length,
      sent: dedupedWhatsapp.filter((i) => Boolean(i.lastSentAt)).length,
    },
  };
}

export async function sendWhatsappReengagement({
  storeKey,
  abandonedTryonId,
  deliveryMode = "manual",
  message = "",
  couponCode = "",
  confirmResend = false,
  sentBy = "merchant",
  mode = "manual",
  appUrl = "",
  fetchImpl = fetch,
}) {
  const shop = normalizeStoreKey(storeKey);
  if (!abandonedTryonId) return { ok: false, error: "invalid_request" };

  const rowRes = await sb(
    `/rest/v1/abandoned_tryons?id=eq.${encodeURIComponent(abandonedTryonId)}&shop_domain=eq.${encodeURIComponent(shop)}&limit=1`,
  );
  const rowBody = await readBody(rowRes);
  const row = Array.isArray(rowBody) ? rowBody[0] : null;
  if (!row) return { ok: false, error: "not_found" };

  const settings = await getReengagementSettings(shop);

  let shopper = null;
  if (row.shopper_id) {
    const shRes = await sb(
      `/rest/v1/shoppers?id=eq.${encodeURIComponent(row.shopper_id)}&deleted_at=is.null&select=id,phone_e164_encrypted,phone_masked&limit=1`,
    );
    const shBody = await readBody(shRes);
    shopper = Array.isArray(shBody) ? shBody[0] || null : null;
  }

  const targetPhone = shopper?.phone_e164_encrypted
    ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
    : "";

  let hasOptIn = false;
  if (row.shopper_id) {
    const cRes = await sb(
      `/rest/v1/shopper_consents?shopper_id=eq.${encodeURIComponent(row.shopper_id)}&scope=eq.merchant_reengagement_whatsapp&select=shopper_id,scope,status,shop_domain,created_at&order=created_at.asc`,
    );
    const cBody = cRes.ok ? (await readBody(cRes)) || [] : [];
    hasOptIn = deriveLatestConsentStatus(cBody, row.shopper_id, "merchant_reengagement_whatsapp", shop);
  }

  const uRes = await sb(
    `/rest/v1/reengagement_unsubscribes?or=(scope.eq.global,shop_domain.eq.${encodeURIComponent(shop)})&select=shopper_id,contact_email_hash,contact_phone_hash,channel,scope,shop_domain`,
  );
  const uBody = uRes.ok ? (await readBody(uRes)) || [] : [];
  const unsubscribed = isContactUnsubscribed(uBody, {
    shopperId: row.shopper_id,
    emailHash: null,
    phoneHash: row.contact_phone_hash,
    shopDomain: shop,
    channel: "whatsapp",
  });

  const since30dIso = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const since7dIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const sFilter = row.shopper_id
    ? `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.whatsapp&sent_at=gte.${encodeURIComponent(since30dIso)}&or=(shopper_id.eq.${encodeURIComponent(row.shopper_id)},abandoned_tryon_id.eq.${encodeURIComponent(row.id)})`
    : `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.whatsapp&abandoned_tryon_id=eq.${encodeURIComponent(row.id)}`;
  const sRes = await sb(`/rest/v1/reengagement_sends?${sFilter}&select=id,abandoned_tryon_id,channel,status,sent_at`);
  const sBody = sRes.ok ? (await readBody(sRes)) || [] : [];
  const successful30d = Array.isArray(sBody) ? sBody.filter((s) => s.status !== "failed") : [];
  const successful7d = successful30d.filter((s) => String(s.sent_at || "") >= since7dIso);
  const sendsForAbandonment = Array.isArray(sBody) ? sBody.filter((s) => s.abandoned_tryon_id === row.id) : [];

  const check = evaluateReengagementEligibility({
    status: row.status,
    channel: "whatsapp",
    hasContact: Boolean(targetPhone),
    hasOptIn,
    isUnsubscribed: unsubscribed,
    sendsForAbandonment,
    sendsLast7d: successful7d.length,
    sendsLast30d: successful30d.length,
    settings,
    confirmResend: Boolean(confirmResend),
  });
  if (!check.eligible) return { ok: false, error: check.reason || "not_eligible" };

  const normalizedDeliveryMode = String(deliveryMode || "manual").trim().toLowerCase() === "meta" ? "meta" : "manual";
  const sendMode = mode === "auto" ? "auto" : "manual";
  const effectiveCoupon = String(couponCode || settings.couponCode || "").trim().slice(0, 64);
  const finalMessage = String(
    message ||
      renderReengagementTemplate(
        settings.whatsappMessage || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage,
        {
          productTitle: row.product_title,
          recommendedSize: row.recommended_size,
          productUrl: row.product_url,
          couponCode: effectiveCoupon,
        },
      ),
  ).trim();

  if (normalizedDeliveryMode === "meta") {
    const waConn = await loadStoreWhatsappStatus({
      sb,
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

    const components = buildRecoveryTemplateComponents({
      productTitle: row.product_title,
      recommendedSize: row.recommended_size,
      couponCode: effectiveCoupon,
      productUrl: row.product_url,
      productHandle: row.product_handle,
    });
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
      await sb(`/rest/v1/reengagement_sends`, {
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
          error_detail: String(metaRes.detail || metaRes.error || "meta_send_failed").slice(0, 300),
          sent_by: String(sentBy || "merchant").slice(0, 120),
          sent_at: nowIso,
        },
      }).catch(() => {});
      return {
        ok: false,
        channel: "whatsapp",
        deliveryMode: "meta",
        error: metaRes.error || "meta_send_failed",
        detail: metaRes.detail || "",
      };
    }

    const logRes = await sb(`/rest/v1/reengagement_sends`, {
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
        sent_by: String(sentBy || "merchant").slice(0, 120),
        sent_at: nowIso,
      },
    });
    if (!logRes.ok) return { ok: false, error: "log_failed", wamid: metaRes.wamid };
    return { ok: true, channel: "whatsapp", deliveryMode: "meta", wamid: metaRes.wamid, status: "sent" };
  }

  // Manual wa.me mode (always preserved)
  const baseAppUrl = String(appUrl || "").replace(/\/$/, "");
  const unsubToken = createUnsubscribeToken({
    shopperId: row.shopper_id || null,
    phoneHash: row.contact_phone_hash || null,
    channel: "whatsapp",
    scope: "shop",
    shopDomain: shop,
  });
  const unsubUrl = baseAppUrl ? `${baseAppUrl}/reengagement/unsubscribe?token=${encodeURIComponent(unsubToken)}` : "";
  const waText = unsubUrl
    ? `${finalMessage}\n\nPara não receber mensagens, responda SAIR ou acesse: ${unsubUrl}`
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

export async function runAutoWhatsappReengagement({
  storeKey = null,
  nowMs = Date.now(),
  limitPerShop = 50,
  fetchImpl = fetch,
} = {}) {
  const { url, key } = serviceConfig();
  if (!url || !key) return { ok: false, error: "supabase_service_missing" };

  const filter = storeKey
    ? `shop_domain=eq.${encodeURIComponent(normalizeStoreKey(storeKey))}`
    : "shop_domain=like.nuvemshop/%";
  const settingsRes = await sb(`/rest/v1/reengagement_settings?${filter}&limit=200`);
  const settingsRows = settingsRes.ok ? (await readBody(settingsRes)) || [] : [];
  if (!Array.isArray(settingsRows) || !settingsRows.length) {
    return { ok: true, shopsChecked: 0, attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }

  let shopsChecked = 0;
  let attempted = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of settingsRows) {
    const shop = normalizeStoreKey(row.shop_domain);
    if (!shop.startsWith("nuvemshop/")) continue;
    const autoOn =
      row.whatsapp_auto_enabled !== undefined
        ? Boolean(row.whatsapp_auto_enabled)
        : Boolean(row.enabled);
    if (!autoOn) continue;
    shopsChecked += 1;

    const waConn = await loadStoreWhatsappStatus({
      sb,
      readBody,
      storePlatform: "nuvemshop",
      storeKey: shop,
    });
    if (!waConn.connected || waConn.templateStatus !== "APPROVED") {
      skipped += 1;
      continue;
    }

    const settings = toSettingsView(row);
    await syncAbandonedTryonsForShop(shop, {
      windowMinutes: settings.abandonmentWindowMinutes,
    }).catch(() => {});
    const cutoffIso = new Date(nowMs - settings.abandonmentWindowMinutes * 60 * 1000).toISOString();
    const minWindowIso = new Date(nowMs - 14 * 86400 * 1000).toISOString();

    const abRes = await sb(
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
        fetchImpl,
      });
      if (res.ok) sent += 1;
      else if (res.error === "meta_send_failed" || res.error === "log_failed" || res.error === "whatsapp_token_unavailable") {
        failed += 1;
      } else {
        skipped += 1;
      }
    }
  }

  return { ok: true, shopsChecked, attempted, sent, skipped, failed };
}
