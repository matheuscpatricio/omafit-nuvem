export function shouldExposeTryonDebug(env = process.env) {
	return String(env.OMAFIT_TRYON_DEBUG || "").trim() === "1";
}

export function withOptionalTryonDebug(payload, debug, env = process.env) {
	if (!shouldExposeTryonDebug(env) || debug == null) return payload;
	return { ...payload, debug };
}
