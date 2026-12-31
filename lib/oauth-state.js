export const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

export function pruneOAuthStates(states, nowMs = Date.now(), ttlMs = OAUTH_STATE_TTL_MS) {
	const next = {};
	for (const [key, value] of Object.entries(states || {})) {
		if (nowMs - Number(value?.createdAt || 0) < ttlMs) {
			next[key] = value;
		}
	}
	return next;
}

export function consumeOAuthState(states, state, nowMs = Date.now(), ttlMs = OAUTH_STATE_TTL_MS) {
	const normalized = String(state || "").trim();
	if (!normalized) {
		return { ok: false, reason: "missing", states: pruneOAuthStates(states, nowMs, ttlMs) };
	}
	const pruned = pruneOAuthStates(states, nowMs, ttlMs);
	if (!pruned[normalized]) {
		return { ok: false, reason: "invalid_or_expired", states: pruned };
	}
	const next = { ...pruned };
	delete next[normalized];
	return { ok: true, states: next };
}
