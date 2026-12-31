
import { hashContactValue, normalizePhoneE164 } from "./reengagement-sync.js";
import { normalizeEmail } from "./reengagement-utils.js";

function phoneHashes(order) {
	const raw =
		order.contact_phone ||
		order.phone ||
		order.customer?.phone ||
		order.shipping_address?.phone ||
		order.billing_phone ||
		order.billing_address?.phone ||
		"";
	const normalized = normalizePhoneE164(raw);
	const phones = new Set();
	if (normalized) phones.add(normalized);

	// O provador salva números brasileiros sem código do país com +55.
	const text = String(raw || "").trim();
	const digits = text.replace(/\D/g, "");
	const country = String(
		order.shipping_address?.country || order.billing_country || order.customer?.default_address?.country || "",
	).toUpperCase();
	if (
		(!country || country === "BR" || country === "BRASIL" || country === "BRAZIL") &&
		!text.startsWith("+") &&
		!text.startsWith("00") &&
		(digits.length === 10 || digits.length === 11)
	) {
		phones.add("+55" + digits);
	}
	return [...phones].map((phone) => hashContactValue(phone)).filter(Boolean);
}

// Mesma regra da Shopify: marca todos os abandonos em aberto desta loja
// com o mesmo e-mail ou telefone. Não altera registros descadastrados.
export async function markNuvemshopAbandonedTryonsRecovered({
	shopKey,
	orderId,
	order,
	supabaseRequest,
}) {
	try {
		const shop = String(shopKey || "").trim().toLowerCase();
		const id = orderId != null ? String(orderId).trim() : "";
		if (!shop.startsWith("nuvemshop/") || !id || !order) {
			return { ok: true, updated: 0 };
		}
		const email = normalizeEmail(
			order.contact_email || order.email || order.customer?.email || "",
		);
		const emailHash = email ? hashContactValue(email) : "";
		const filters = [];
		if (emailHash) filters.push("contact_email_hash.eq." + encodeURIComponent(emailHash));
		for (const hash of phoneHashes(order)) {
			filters.push("contact_phone_hash.eq." + encodeURIComponent(hash));
		}
		if (!filters.length) return { ok: true, updated: 0 };

		const recoveredAt = order.created_at || new Date().toISOString();
		const response = await supabaseRequest(
			"abandoned_tryons?shop_domain=eq." +
				encodeURIComponent(shop) +
				"&status=eq.abandoned&or=(" +
				filters.join(",") +
				")&select=id",
			{
				method: "PATCH",
				headers: { Prefer: "return=representation" },
				body: JSON.stringify({
					status: "recovered",
					recovered_order_id: id,
					recovered_at: recoveredAt,
					updated_at: new Date().toISOString(),
				}),
			},
		);
		if (!response?.ok) {
			console.warn("[reengagement] order recovery update failed", {
				status: response?.status || null,
			});
			return { ok: false, updated: 0 };
		}
		const rows = await response.json().catch(() => []);
		return { ok: true, updated: Array.isArray(rows) ? rows.length : 0 };
	} catch {
		console.warn("[reengagement] order recovery update failed");
		return { ok: false, updated: 0 };
	}
}
