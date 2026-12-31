function isShopifyShopDomain(domain) {
	return /\.myshopify\.com$/i.test(String(domain || "").trim());
}

function shouldManageNuvemshopWidgetDomain(domain) {
	const normalized = String(domain || "").trim();
	if (!normalized || isShopifyShopDomain(normalized)) return false;
	return true;
}

function uniqueNuvemshopDomains(domains) {
	return Array.from(
		new Set(
			(domains || [])
				.map((value) => String(value || "").trim())
				.filter(shouldManageNuvemshopWidgetDomain),
		),
	);
}

async function deactivateWidgetKeysForShopDomains(domains, supabaseRequest) {
	const managedDomains = uniqueNuvemshopDomains(domains);
	for (const domain of managedDomains) {
		await supabaseRequest(`widget_keys?shop_domain=eq.${encodeURIComponent(domain)}`, {
			method: "PATCH",
			headers: { Prefer: "return=minimal" },
			body: JSON.stringify({
				is_active: false,
				status: "inactive",
				updated_at: new Date().toISOString(),
			}),
		}).catch(() => null);
	}
	return managedDomains;
}

/**
 * Uninstall do app Nuvemshop: remove credenciais locais e desativa widget_keys
 * sem apagar linhas compartilhadas com Shopify em widget_keys/widget_configurations.
 */
export async function handleNuvemshopAppUninstalled({
	storeId,
	shopKey,
	storeUrl,
	supabaseRequest,
	deleteSession,
	deleteNuvemshopCredential,
}) {
	const deactivatedDomains = await deactivateWidgetKeysForShopDomains(
		[shopKey, storeUrl],
		supabaseRequest,
	);
	if (storeId) {
		deleteSession?.(storeId);
		await deleteNuvemshopCredential?.(storeId).catch(() => null);
	}
	return {
		ok: true,
		deactivatedWidgetDomains: deactivatedDomains,
		preservedSharedTables: ["widget_keys", "widget_configurations"],
	};
}

async function deleteQueries(supabaseDelete, queries) {
	await Promise.all(
		(queries || []).map((query) => Promise.resolve(supabaseDelete?.(query)).catch(() => null)),
	);
}

/**
 * LGPD store/redact: apaga dados da loja Nuvemshop.
 * Dominios Shopify (*.myshopify.com) ficam de fora porque a tabela e compartilhada.
 */
export async function handleStoreRedact({
	storeId,
	shopKey,
	storeUrl,
	supabaseRequest,
	supabaseDelete,
	deleteSession,
	deleteNuvemshopCredential,
}) {
	const domains = uniqueNuvemshopDomains([shopKey, storeUrl]);
	const queries = [];
	for (const domain of domains) {
		const encoded = encodeURIComponent(domain);
		queries.push(
			`session_analytics?shop_domain=eq.${encoded}`,
			`user_measurements?shop_domain=eq.${encoded}`,
			`size_charts?shop_domain=eq.${encoded}`,
			`order_analytics_omafit?shop_domain=eq.${encoded}`,
			`widget_email_leads?shop_domain=eq.${encoded}`,
			`shop_klaviyo_connections?shop_domain=eq.${encoded}`,
			`widget_configurations?shop_domain=eq.${encoded}`,
			`widget_keys?shop_domain=eq.${encoded}`,
		);
	}
	if (storeId) {
		const encodedId = encodeURIComponent(String(storeId));
		queries.push(
			`nuvemshop_stores?store_id=eq.${encodedId}`,
			`nuvemshop_tryon_jobs?store_id=eq.${encodedId}`,
			`billing_usage_charges?store_id=eq.${encodedId}`,
			`nuvemshop_privacy_exports?store_id=eq.${encodedId}`,
		);
		if (String(shopKey || "").startsWith("nuvemshop/")) {
			queries.push(`shopify_shops?shop_domain=eq.${encodeURIComponent(shopKey)}`);
		}
	}
	await deleteQueries(supabaseDelete, queries);
	const deactivatedDomains = await deactivateWidgetKeysForShopDomains(
		[shopKey, storeUrl],
		supabaseRequest,
	);
	if (storeId) {
		deleteSession?.(storeId);
		await deleteNuvemshopCredential?.(storeId).catch(() => null);
	}
	return {
		ok: true,
		deactivatedWidgetDomains: deactivatedDomains,
		deletedDomains: domains,
	};
}

export async function handleCustomerRedact({
	shopKey,
	storeUrl,
	customerId,
	orderIds,
	supabaseDelete,
}) {
	const domains = uniqueNuvemshopDomains([shopKey, storeUrl]);
	const id = String(customerId || "").trim();
	const orders = (Array.isArray(orderIds) ? orderIds : [])
		.map((value) => String(value || "").trim())
		.filter(Boolean);
	if (!domains.length || (!id && orders.length === 0)) {
		return { ok: true, skipped: true };
	}
	const queries = [];
	for (const domain of domains) {
		const encodedDomain = encodeURIComponent(domain);
		if (id) {
			const encodedId = encodeURIComponent(id);
			queries.push(
				`session_analytics?shop_domain=eq.${encodedDomain}&customer_id=eq.${encodedId}`,
				`user_measurements?shop_domain=eq.${encodedDomain}&customer_id=eq.${encodedId}`,
			);
		}
		for (const orderId of orders) {
			queries.push(
				`order_analytics_omafit?shop_domain=eq.${encodedDomain}&order_id=eq.${encodeURIComponent(orderId)}`,
			);
		}
	}
	await deleteQueries(supabaseDelete, queries);
	return { ok: true };
}

export async function handleCustomerDataRequest({
	shopKey,
	storeUrl,
	customerId,
	supabaseSelectAll,
}) {
	const domains = uniqueNuvemshopDomains([shopKey, storeUrl]);
	if (!domains.length || !customerId) {
		return { ok: true, data: { sessions: [], measurements: [] } };
	}
	const cid = encodeURIComponent(String(customerId));
	const sessions = [];
	const measurements = [];
	for (const domain of domains) {
		const encoded = encodeURIComponent(domain);
		const foundSessions = await supabaseSelectAll(
			`session_analytics?shop_domain=eq.${encoded}&customer_id=eq.${cid}&select=id,created_at,recommended_size,gender`,
		).catch(() => []);
		const foundMeasurements = await supabaseSelectAll(
			`user_measurements?shop_domain=eq.${encoded}&customer_id=eq.${cid}&select=id,created_at,gender,height,weight`,
		).catch(() => []);
		if (Array.isArray(foundSessions)) sessions.push(...foundSessions);
		if (Array.isArray(foundMeasurements)) measurements.push(...foundMeasurements);
	}
	return { ok: true, data: { sessions, measurements } };
}
