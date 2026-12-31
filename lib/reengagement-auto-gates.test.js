import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	saveReengagementSettings,
	sendManualReengagement,
	runAutoWhatsappReengagement,
	parseAutoAllowlist,
	isPhoneAllowedByAutoAllowlist,
} from "./reengagement.js";
import { readFileSync } from "node:fs";
import { handleAutoDispatchRequest } from "./reengagement-dispatch.js";

function eq(actual, expected) {
	expect(actual).toEqual(expected);
}


const TEST_PII_KEY = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://mock.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST = "+5571999991471";
delete process.env.OMAFIT_REENGAGEMENT_AUTO_OPEN;
process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY.toString("base64");

function encryptPii(plaintext) {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", TEST_PII_KEY, iv);
	const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `enc:v1:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}

function jsonResp(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function createMockEnv({
	settingsRows = [],
	abandonedRows = [],
	shopper = null,
	consents = [],
	unsubscribes = [],
	profiles = [],
	priorSends = [],
	claimConflict = false,
	metaOk = true,
} = {}) {
	const calls = { meta: [], claims: [], patches: [], settingsUpserts: [] };

	const fetchImpl = async (urlStr, opts = {}) => {
		const url = String(urlStr);
		const method = String(opts.method || "GET").toUpperCase();
		const body = opts.body ? JSON.parse(opts.body) : null;

		if (url.includes("graph.facebook.com")) {
			calls.meta.push({ url, method, body });
			if (!metaOk) return jsonResp({ error: { message: "Meta error", code: 131030 } }, 400);
			return jsonResp({ messages: [{ id: "wamid.nuvem.123" }] }, 200);
		}
		if (url.includes("/rest/v1/reengagement_settings")) {
			if (method === "POST") {
				calls.settingsUpserts.push({ url, body });
				return jsonResp([body], 201);
			}
			return jsonResp(settingsRows, 200);
		}
		if (url.includes("/rest/v1/shop_whatsapp_connections")) {
			return jsonResp([
				{
					id: "conn-nuv-1",
					store_platform: "nuvemshop",
					store_key: "nuvemshop/6994912",
					phone_number_id: "1279287221928200",
					waba_id: "waba-nuv-1",
					display_phone: "+1 555-188-1298",
					access_token: encryptPii("meta-nuvem-token"),
					connected_at: "2026-12-24T20:00:00Z",
				},
			]);
		}
		if (url.includes("/rest/v1/whatsapp_templates")) {
			return jsonResp([
				{
					name: "omafit_tryon_recovery_v1",
					language: "pt_BR",
					status: "APPROVED",
					synced_at: "2026-12-28T04:00:00Z",
				},
			]);
		}
		if (url.includes("/rest/v1/abandoned_tryons")) return jsonResp(abandonedRows);
		if (url.includes("/rest/v1/shoppers")) return jsonResp(shopper ? [shopper] : []);
		if (url.includes("/rest/v1/shopper_consents")) return jsonResp(consents);
		if (url.includes("/rest/v1/reengagement_unsubscribes")) return jsonResp(unsubscribes);
		if (url.includes("/rest/v1/shopper_shop_profiles")) return jsonResp(profiles);
		if (url.includes("/rest/v1/reengagement_sends")) {
			if (method === "GET") return jsonResp(priorSends);
			if (method === "POST") {
				calls.claims.push(body);
				if (claimConflict) {
					return jsonResp({ code: "23505", message: "duplicate key value" }, 409);
				}
				return jsonResp([{ ...body, id: "claim-nuv-1" }], 201);
			}
			if (method === "PATCH") {
				calls.patches.push({ url, body });
				return jsonResp([{ id: "claim-nuv-1", ...body }], 200);
			}
		}
		return jsonResp([], 200);
	};

	return { fetchImpl, calls };
}

const BASE_ABANDONED = {
	id: "ab-nuv-1",
	shop_domain: "nuvemshop/6994912",
	shopper_id: "shopper-nuv-1",
	status: "abandoned",
	phone_masked: "+55 ** ****-1471",
	contact_phone_hash: "hash-phone-nuv-1",
	product_title: "Camiseta Linho",
	product_handle: "camiseta-linho",
	product_url: "https://loja.nuvemshop.com/produtos/camiseta-linho",
	recommended_size: "G",
	tryon_at: "2026-12-30T10:00:00Z",
};

const BASE_SHOPPER = {
	id: "shopper-nuv-1",
	email: "cliente@example.com",
	phone_e164_encrypted: encryptPii("+5571999991471"),
	phone_masked: "+55 ** ****-1471",
};

const GRANTED_CONSENT = [
	{
		shopper_id: "shopper-nuv-1",
		scope: "merchant_reengagement_whatsapp",
		status: "granted",
		shop_domain: "nuvemshop/6994912",
		created_at: "2026-12-24T21:12:44Z",
	},
];

describe("Nuvemshop reengagement settings save & auto-dispatch safety gates", () => {
	it("saveReengagementSettings sets enabled=true when whatsappAutoEnabled=true is saved without explicit enabled", async () => {
		const { fetchImpl, calls } = createMockEnv();
		const res = await saveReengagementSettings(
			"nuvemshop/6994912",
			{ whatsappAutoEnabled: true, abandonmentWindowMinutes: 30 },
			{ fetchImpl },
		);
		expect(res.ok).toBe(true);
		expect(calls.settingsUpserts).toHaveLength(1);
		expect(calls.settingsUpserts[0].url).toContain("on_conflict=shop_domain");
		expect(calls.settingsUpserts[0].body.enabled).toBe(true);
		expect(calls.settingsUpserts[0].body.whatsapp_auto_enabled).toBe(true);
		expect(calls.settingsUpserts[0].body.abandonment_window_minutes).toBe(30);
	});

	it("requires BOTH enabled=true AND whatsapp_auto_enabled=true", async () => {
		for (const row of [
			{ shop_domain: "nuvemshop/6994912", enabled: false, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: false, abandonment_window_minutes: 60 },
		]) {
			const { fetchImpl, calls } = createMockEnv({
				settingsRows: [row],
				abandonedRows: [BASE_ABANDONED],
				shopper: BASE_SHOPPER,
				consents: GRANTED_CONSENT,
			});
			const res = await runAutoWhatsappReengagement({
				storeKey: "nuvemshop/6994912",
				skipSync: true,
				fetchImpl,
			});
			expect(res.ok).toBe(true);
			expect(res.shopsChecked).toBe(0);
			expect(res.sent).toBe(0);
			expect(calls.meta).toHaveLength(0);
		}
	});

	it("skips revoked consent and shopper_shop_profiles WhatsApp opt-out", async () => {
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const { fetchImpl, calls } = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			profiles: [{ id: "p-1", marketing_whatsapp_revoked_at: "2026-12-29T10:00:00Z", consent_revoked_at: null }],
		});
		const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
		expect(res.sent).toBe(0);
		expect(res.skipped).toBe(1);
		expect(calls.meta).toHaveLength(0);
	});

	it("skips when prior manual send exists for abandoned_tryon_id", async () => {
		const { fetchImpl, calls } = createMockEnv({
			settingsRows: [
				{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
			],
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			priorSends: [{ id: "s-1", abandoned_tryon_id: "ab-nuv-1", channel: "whatsapp", mode: "manual", status: "sent", sent_at: "2026-12-28T10:00:00Z" }],
		});
		const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
		expect(res.sent).toBe(0);
		expect(res.skipped).toBe(1);
		expect(calls.claims).toHaveLength(0);
		expect(calls.meta).toHaveLength(0);
	});

	it("claims atomically with pending status and skips on 409/23505 conflict without calling Meta", async () => {
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const conflict = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
			claimConflict: true,
		});
		const conflictRes = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl: conflict.fetchImpl });
		expect(conflictRes.sent).toBe(0);
		expect(conflictRes.skipped).toBe(1);
		expect(conflict.calls.claims).toHaveLength(1);
		expect(conflict.calls.claims[0].status).toBe("pending");
		expect(conflict.calls.meta).toHaveLength(0);

		const happy = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const happyRes = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl: happy.fetchImpl });
		expect(happyRes.sent).toBe(1);
		expect(happy.calls.claims[0].status).toBe("pending");
		expect(happy.calls.meta).toHaveLength(1);
		expect(happy.calls.patches[0].body.status).toBe("sent");
		expect(happy.calls.patches[0].body.provider_message_id).toBe("wamid.nuvem.123");
	});

	it("enforces OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST and supports dryRun", async () => {
		expect(isPhoneAllowedByAutoAllowlist("+5571999991471", parseAutoAllowlist("+5571999991471"))).toBe(true);
		const settingsRows = [
			{ shop_domain: "nuvemshop/6994912", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
		];
		const blocked = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const blockedRes = await runAutoWhatsappReengagement({
			skipSync: true,
			allowlist: "+5511999990000",
			fetchImpl: blocked.fetchImpl,
		});
		expect(blockedRes.sent).toBe(0);
		expect(blockedRes.skipped).toBe(1);
		expect(blocked.calls.meta).toHaveLength(0);

		const dry = createMockEnv({
			settingsRows,
			abandonedRows: [BASE_ABANDONED],
			shopper: BASE_SHOPPER,
			consents: GRANTED_CONSENT,
		});
		const dryRes = await runAutoWhatsappReengagement({
			skipSync: true,
			dryRun: true,
			allowlist: "+5571999991471",
			fetchImpl: dry.fetchImpl,
		});
		expect(dryRes.ok).toBe(true);
		expect(dryRes.dryRun).toBe(true);
		expect(dryRes.sent).toBe(0);
		expect(dryRes.wouldSend).toBe(1);
		expect(dryRes.candidates).toHaveLength(1);
		expect(dryRes.candidates[0].abandonedTryonId).toBe("ab-nuv-1");
		expect(dry.calls.claims).toHaveLength(0);
		expect(dry.calls.meta).toHaveLength(0);
	});
});


const LISTED = "+15550000001";
const UNLISTED = "+15550000002";
const NO_CONSENT = "+15550000003";

async function withGateEnv(values, fn) {
  const saved = new Map();
  for (const key of [
    "OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST",
    "OMAFIT_REENGAGEMENT_AUTO_OPEN",
    "OMAFIT_REENGAGEMENT_CRON_SECRET",
    "OMAFIT_WHATSAPP_PROXY_SECRET",
  ]) saved.set(key, process.env[key]);
  const originalInfo = console.info;
  const logs = [];
  console.info = (...args) => logs.push(args);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn(logs);
  } finally {
    console.info = originalInfo;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function multiCandidateEnv() {
  const phones = [LISTED, UNLISTED, NO_CONSENT];
  const abandoned = phones.map((_, i) => ({
    ...BASE_ABANDONED,
    id: "multi-ab-" + i,
    shopper_id: "multi-shopper-" + i,
  }));
  const shoppers = phones.map((phone, i) => ({
    ...BASE_SHOPPER,
    id: "multi-shopper-" + i,
    email: "candidate" + i + "@example.com",
    phone_e164_encrypted: encryptPii(phone),
  }));
  const consents = phones.slice(0, 2).map((_, i) => ({
    ...GRANTED_CONSENT[0],
    shopper_id: "multi-shopper-" + i,
  }));
  const mock = createMockEnv({
    settingsRows: [{
      shop_domain: BASE_ABANDONED.shop_domain,
      enabled: true,
      whatsapp_auto_enabled: true,
      abandonment_window_minutes: 60,
    }],
    abandonedRows: abandoned,
    consents,
  });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/rest/v1/abandoned_tryons" && u.searchParams.has("id")) {
      const id = u.searchParams.get("id").slice(3);
      return jsonResp(abandoned.filter((row) => row.id === id));
    }
    if (u.pathname === "/rest/v1/shoppers") {
      const id = u.searchParams.get("id").slice(3);
      return jsonResp(shoppers.filter((row) => row.id === id));
    }
    if (u.pathname === "/rest/v1/shopper_consents") {
      const id = u.searchParams.get("shopper_id").slice(3);
      return jsonResp(consents.filter((row) => row.shopper_id === id));
    }
    return mock.fetchImpl(url, opts);
  };
  return { fetchImpl, calls: mock.calls };
}

async function checkDispatchMode({ allowlist, open, mode, expected }) {
  await withGateEnv({
    OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST: allowlist,
    OMAFIT_REENGAGEMENT_AUTO_OPEN: open,
  }, async (logs) => {
    const nowMs = Date.parse("2026-12-31T10:00:00Z");
    const dry = multiCandidateEnv();
    const dryRes = await runAutoWhatsappReengagement({
      skipSync: true, dryRun: true, nowMs, fetchImpl: dry.fetchImpl,
    });
    eq(dryRes.ok, true);
    eq(dryRes.allowlistMode, mode);
    eq(dryRes.wouldSend, expected.length);
    eq(dry.calls.claims.length, 0);
    eq(dry.calls.meta.length, 0);
    const emptyDry = await runAutoWhatsappReengagement({
      skipSync: true, dryRun: true, nowMs, fetchImpl: createMockEnv().fetchImpl,
    });
    eq(emptyDry.allowlistMode, mode);

    const live = multiCandidateEnv();
    const res = await runAutoWhatsappReengagement({
      skipSync: true, nowMs, fetchImpl: live.fetchImpl,
    });
    eq(res.ok, true);
    eq(res.allowlistMode, mode);
    eq(res.sent, expected.length);
    eq(live.calls.meta.map((call) => call.body.to), expected.map((phone) => phone.slice(1)));
    eq(live.calls.claims.length, expected.length);
    if (mode === "closed") {
      eq(res.skipped, 3);
      const closedLogs = logs.filter((args) => args[1]?.reason === "allowlist_empty_closed");
      eq(closedLogs.length, 6);
      const direct = multiCandidateEnv();
      const skipped = await sendManualReengagement({
        storeKey: BASE_ABANDONED.shop_domain,
        abandonedTryonId: "multi-ab-0",
        channel: "whatsapp",
        deliveryMode: "meta",
        mode: "auto",
        fetchImpl: direct.fetchImpl,
      });
      eq(skipped.error, "allowlist_empty_closed");
      eq(skipped.skipped, true);
      eq(direct.calls.claims.length, 0);
      eq(direct.calls.meta.length, 0);
    }
  });
}


async function callRoute({ dry, headers, onRun }) {
  let status;
  let body;
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  await handleAutoDispatchRequest({
    req: { headers: normalized },
    res: {},
    reqUrl: new URL("https://example.com/api/reengagement/auto-dispatch" + (dry ? "?dry_run=1" : "")),
    sendJson: (_, code, payload) => { status = code; body = payload; },
    readJsonBody: async () => ({}),
  }, onRun ? { runner: async () => { onRun(); return { ok: true }; } } : {});
  return { status, body };
}

async function callDefaultRoute(dry) {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  eq(source.includes('import { handleAutoDispatchRequest } from "./lib/reengagement-dispatch.js";'), true);
  const start = source.indexOf('if (pathname === "/api/reengagement/auto-dispatch" && method === "POST")');
  const end = source.indexOf('if (pathname === "/api/reengagement" ||', start);
  eq(start >= 0 && end > start, true);
  eq(source.slice(start, end).includes("return handleAutoDispatchRequest({ req, res, reqUrl, sendJson, readJsonBody });"), true);
  return callRoute({ dry, headers: {} });
}

describe("Nuvemshop fail-closed automatic dispatch", () => {
it("fail-closed: empty, unset, or invalid allowlist sends nothing", async () => {
  eq(isPhoneAllowedByAutoAllowlist(LISTED, parseAutoAllowlist("")), false);
  for (const allowlist of [undefined, "", "   ", " , ; ", "invalid"]) {
    await checkDispatchMode({ allowlist, open: undefined, mode: "closed", expected: [] });
  }
});

it("allowlist set: sends only to listed numbers", async () => {
  await checkDispatchMode({
    allowlist: LISTED, open: undefined, mode: "allowlist", expected: [LISTED],
  });
  await checkDispatchMode({
    allowlist: LISTED, open: "false", mode: "allowlist", expected: [LISTED],
  });
});

it("OPEN=true: sends to all eligible shoppers and preserves consent checks", async () => {
  for (const open of ["true", "TRUE", "True"]) {
    for (const allowlist of [undefined, LISTED]) {
      await checkDispatchMode({
        allowlist, open, mode: "open", expected: [LISTED, UNLISTED],
      });
    }
  }
});

it("OPEN=false or garbage with no allowlist remains closed", async () => {
  for (const open of ["false", "", "1", "yes", "on", "garbage", " true", "true "]) {
    await checkDispatchMode({ allowlist: undefined, open, mode: "closed", expected: [] });
  }
});

it("auto-dispatch rejects requests when cron and fallback secrets are not configured", async () => {
  const missing = [undefined, "", "   "];
  for (const primary of missing) {
    for (const fallback of missing) {
      await withGateEnv({
        OMAFIT_REENGAGEMENT_CRON_SECRET: primary,
        OMAFIT_WHATSAPP_PROXY_SECRET: fallback,
        OMAFIT_REENGAGEMENT_AUTO_OPEN: "true",
      }, async () => {
        const live = multiCandidateEnv();
        const originalFetch = global.fetch;
        let fetchCalls = 0;
        global.fetch = async (url, opts) => {
          fetchCalls += 1;
          return live.fetchImpl(url, opts);
        };
        try {
          for (const dry of [false, true]) {
            for (const headers of [
              {},
              { "X-Omafit-Cron-Secret": "" },
              { "X-Omafit-Cron-Secret": "anything" },
              { Authorization: "Bearer anything" },
            ]) {
              let runnerCalls = 0;
              const response = await callRoute({ dry, headers, onRun: () => { runnerCalls += 1; } });
              eq(response.status, 503);
              eq(response.body.error, "cron_secret_not_configured");
              eq(runnerCalls, 0);
            }
            const defaultResponse = await callDefaultRoute(dry);
            eq(defaultResponse.status, 503);
            eq(defaultResponse.body.error, "cron_secret_not_configured");
          }
          eq(fetchCalls, 0);
          eq(live.calls.meta.length, 0);
          eq(live.calls.claims.length, 0);
        } finally {
          global.fetch = originalFetch;
        }
      });
    }
  }
});

it("auto-dispatch accepts configured primary or fallback secret and rejects invalid credentials", async () => {
  const configs = [
    { primary: "primary-secret", fallback: undefined },
    { primary: "primary-secret", fallback: "fallback-secret" },
    { primary: undefined, fallback: "fallback-secret" },
    { primary: "", fallback: "fallback-secret" },
    { primary: "   ", fallback: "fallback-secret" },
  ];
  for (const config of configs) {
    await withGateEnv({
      OMAFIT_REENGAGEMENT_CRON_SECRET: config.primary,
      OMAFIT_WHATSAPP_PROXY_SECRET: config.fallback,
    }, async () => {
      const secret = (config.primary || "").trim() || config.fallback;
      for (const headers of [
        { "X-Omafit-Cron-Secret": secret },
        { Authorization: "Bearer " + secret },
      ]) {
        let runs = 0;
        const response = await callRoute({ dry: true, headers, onRun: () => { runs += 1; } });
        eq(response.status, 200);
        eq(runs, 1);
      }
      for (const headers of [{}, { "X-Omafit-Cron-Secret": "wrong" }, { "X-Omafit-Cron-Secret": "x".repeat(secret.length) }]) {
        let runs = 0;
        const response = await callRoute({ dry: false, headers, onRun: () => { runs += 1; } });
        eq(response.status, 401);
        eq(runs, 0);
      }
    });
  }
});



});
