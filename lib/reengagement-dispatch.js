import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import { runAutoWhatsappReengagement } from "./reengagement.js";

export async function handleAutoDispatchRequest(
	{ req, res, reqUrl, sendJson, readJsonBody },
	{ runner = runAutoWhatsappReengagement, env = process.env } = {},
) {
	const expectedSecret =
		String(env.OMAFIT_REENGAGEMENT_CRON_SECRET || "").trim() ||
		String(env.OMAFIT_WHATSAPP_PROXY_SECRET || "").trim();
	if (!expectedSecret) {
		sendJson(res, 503, { error: "cron_secret_not_configured" });
		return true;
	}
	const authHeader = String(req.headers.authorization || "");
	const bearer = authHeader.startsWith("Bearer ")
		? authHeader.slice(7).trim()
		: "";
	const provided =
		bearer || String(req.headers["x-omafit-cron-secret"] || "").trim();
	const bufA = Buffer.from(provided, "utf8");
	const bufB = Buffer.from(expectedSecret, "utf8");
	if (
		!bufA.length ||
		bufA.length !== bufB.length ||
		!crypto.timingSafeEqual(bufA, bufB)
	) {
		sendJson(res, 401, { error: "unauthorized" });
		return true;
	}
	try {
		const payload = (await readJsonBody(req)) || {};
		const dryRunQuery = String(reqUrl.searchParams.get("dry_run") || "")
			.trim()
			.toLowerCase();
		const dryRun =
			dryRunQuery === "1" ||
			dryRunQuery === "true" ||
			Boolean(payload.dryRun ?? payload.dry_run);
		const result = await runner({
			storeKey: payload.storeKey ? String(payload.storeKey) : null,
			limitPerShop: payload.limitPerShop ? Number(payload.limitPerShop) : 50,
			dryRun,
		});
		sendJson(res, result.ok ? 200 : 500, result);
	} catch (error) {
		sendJson(res, 500, { error: error.message || "auto_dispatch_failed" });
	}
	return true;
}
