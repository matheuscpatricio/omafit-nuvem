import { useMemo, useState } from "react";
import type { OmafitAnalyticsSummary } from "../shared/models";
import { cardStyle, subtleTextStyle } from "./adminUi";
import { useI18n } from "./i18n";

type AnalyticsCopy = {
	pageTitle: string;
	pageSubtitle: string;
	period7: string;
	period30: string;
	period90: string;
	reload: string;
	loading: string;
	noData: string;
	kpiSessions: string;
	kpiSessionsSub: (pct: string | null) => string;
	kpiOrders: string;
	kpiOrdersSub: (pct: string | null) => string;
	kpiRevenue: string;
	kpiRevenueSub: (totalOrders: number | null | undefined) => string;
	kpiReturns: string;
	kpiReturnsSub: (rate: string | null, delta: number | null) => string;
	heatmapTitle: string;
	heatmapSubtitle: string;
	heatmapSearchPlaceholder: string;
	heatmapTop15: string;
	heatmapAll: string;
	heatmapProductCol: string;
	heatmapTotalCol: string;
	heatmapEmpty: string;
	heatmapLegendLow: string;
	heatmapLegendHigh: string;
	heatmapTopSizeLabel: string;
	rankingTitle: string;
	rankingSubtitle: string;
	rankingProduct: string;
	rankingSessions: string;
	rankingTopSize: string;
	rankingPreferredFit: string;
	rankingOrdersConv: string;
	rankingEmpty: string;
	audienceTitle: string;
	audienceSubtitle: (n: number) => string;
	audienceSizes: string;
	audienceFit: string;
	audienceGender: string;
	genderFemale: string;
	genderMale: string;
	avgHeight: string;
	avgWeight: string;
	fitTight: string;
	fitRegular: string;
	fitLoose: string;
	noProfileData: string;
	unnamedProduct: string;
};

const COPY: Record<"pt-BR" | "en" | "es", AnalyticsCopy> = {
	"pt-BR": {
		pageTitle: "Dados",
		pageSubtitle: "Desempenho do provador virtual e demanda real por produto e tamanho.",
		period7: "Últimos 7 dias",
		period30: "Últimos 30 dias",
		period90: "Últimos 90 dias",
		reload: "Atualizar",
		loading: "Carregando...",
		noData: "Ainda não há provas registradas neste período.",
		kpiSessions: "Provas",
		kpiSessionsSub: (pct) => (pct != null ? `${pct}% com recomendação` : "Sem recomendações no período"),
		kpiOrders: "Pedidos atribuídos",
		kpiOrdersSub: (pct) => (pct != null ? `${pct}% de conversão` : "Sem conversão calculada"),
		kpiRevenue: "Receita atribuída",
		kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} pedidos totais na loja` : "Pedidos via Omafit"),
		kpiReturns: "Devoluções / Trocas",
		kpiReturnsSub: (rate, delta) => {
			const parts: string[] = [];
			if (rate != null) parts.push(`${rate}% dos pedidos`);
			if (delta != null) {
				const sign = delta > 0 ? "+" : "";
				parts.push(`${sign}${delta}% vs antes`);
			}
			return parts.length > 0 ? parts.join(" · ") : "Sem devoluções no período";
		},
		heatmapTitle: "Mapa de calor: Produto × Tamanho",
		heatmapSubtitle: "Veja rapidamente quais tamanhos têm maior demanda em cada peça para planejar reposição de grade.",
		heatmapSearchPlaceholder: "Buscar produto...",
		heatmapTop15: "Top 15",
		heatmapAll: "Todos",
		heatmapProductCol: "Produto",
		heatmapTotalCol: "Total",
		heatmapEmpty: "Nenhuma recomendação por produto encontrada para este filtro.",
		heatmapLegendLow: "Menor demanda",
		heatmapLegendHigh: "Maior demanda",
		heatmapTopSizeLabel: "Líder",
		rankingTitle: "Ranking de Produtos",
		rankingSubtitle: "Compare volume de provas, tamanho líder, ajuste preferido e conversão por peça.",
		rankingProduct: "Produto",
		rankingSessions: "Provas",
		rankingTopSize: "Tamanho mais pedido",
		rankingPreferredFit: "Ajuste preferido",
		rankingOrdersConv: "Pedidos / Conversão",
		rankingEmpty: "Nenhum produto provado neste período.",
		audienceTitle: "Perfil do Público",
		audienceSubtitle: (n) =>
			n > 0 ? `Baseado em ${n} sessões com medidas preenchidas no período.` : "Sem perfil de medidas neste período.",
		audienceSizes: "Distribuição de tamanhos",
		audienceFit: "Preferência de ajuste",
		audienceGender: "Médias por gênero",
		genderFemale: "Feminino",
		genderMale: "Masculino",
		avgHeight: "Altura média",
		avgWeight: "Peso médio",
		fitTight: "Justo",
		fitRegular: "Regular",
		fitLoose: "Largo",
		noProfileData: "Sem dados no período",
		unnamedProduct: "Produto sem título",
	},
	en: {
		pageTitle: "Analytics",
		pageSubtitle: "Virtual try-on performance and real size demand by product.",
		period7: "Last 7 days",
		period30: "Last 30 days",
		period90: "Last 90 days",
		reload: "Refresh",
		loading: "Loading...",
		noData: "No try-on sessions recorded in this period yet.",
		kpiSessions: "Try-ons",
		kpiSessionsSub: (pct) => (pct != null ? `${pct}% with size recommendation` : "No recommendations yet"),
		kpiOrders: "Attributed orders",
		kpiOrdersSub: (pct) => (pct != null ? `${pct}% conversion` : "Conversion unavailable"),
		kpiRevenue: "Attributed revenue",
		kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} total store orders` : "Orders via Omafit"),
		kpiReturns: "Returns / Exchanges",
		kpiReturnsSub: (rate, delta) => {
			const parts: string[] = [];
			if (rate != null) parts.push(`${rate}% of orders`);
			if (delta != null) {
				const sign = delta > 0 ? "+" : "";
				parts.push(`${sign}${delta}% vs before`);
			}
			return parts.length > 0 ? parts.join(" · ") : "No returns in period";
		},
		heatmapTitle: "Heatmap: Product × Size",
		heatmapSubtitle: "Spot size demand per product at a glance to guide inventory restocking.",
		heatmapSearchPlaceholder: "Search product...",
		heatmapTop15: "Top 15",
		heatmapAll: "All",
		heatmapProductCol: "Product",
		heatmapTotalCol: "Total",
		heatmapEmpty: "No product recommendations found for this filter.",
		heatmapLegendLow: "Lower demand",
		heatmapLegendHigh: "Higher demand",
		heatmapTopSizeLabel: "Top",
		rankingTitle: "Product Ranking",
		rankingSubtitle: "Compare try-ons, most requested size, preferred fit, and conversion per product.",
		rankingProduct: "Product",
		rankingSessions: "Try-ons",
		rankingTopSize: "Most requested size",
		rankingPreferredFit: "Preferred fit",
		rankingOrdersConv: "Orders / Conversion",
		rankingEmpty: "No products tried on in this period.",
		audienceTitle: "Audience Profile",
		audienceSubtitle: (n) =>
			n > 0 ? `Based on ${n} sessions with body measurements in this period.` : "No measurement profiles in this period.",
		audienceSizes: "Size distribution",
		audienceFit: "Fit preference",
		audienceGender: "Averages by gender",
		genderFemale: "Female",
		genderMale: "Male",
		avgHeight: "Avg height",
		avgWeight: "Avg weight",
		fitTight: "Tight",
		fitRegular: "Regular",
		fitLoose: "Loose",
		noProfileData: "No data in period",
		unnamedProduct: "Untitled product",
	},
	es: {
		pageTitle: "Datos",
		pageSubtitle: "Rendimiento del probador virtual y demanda real por producto y talla.",
		period7: "Últimos 7 días",
		period30: "Últimos 30 días",
		period90: "Últimos 90 días",
		reload: "Actualizar",
		loading: "Cargando...",
		noData: "Aún no hay pruebas registradas en este período.",
		kpiSessions: "Pruebas",
		kpiSessionsSub: (pct) => (pct != null ? `${pct}% con recomendación` : "Sin recomendaciones en el período"),
		kpiOrders: "Pedidos atribuidos",
		kpiOrdersSub: (pct) => (pct != null ? `${pct}% de conversión` : "Sin conversión calculada"),
		kpiRevenue: "Ingresos atribuidos",
		kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} pedidos totales en la tienda` : "Pedidos vía Omafit"),
		kpiReturns: "Devoluciones / Cambios",
		kpiReturnsSub: (rate, delta) => {
			const parts: string[] = [];
			if (rate != null) parts.push(`${rate}% de los pedidos`);
			if (delta != null) {
				const sign = delta > 0 ? "+" : "";
				parts.push(`${sign}${delta}% vs antes`);
			}
			return parts.length > 0 ? parts.join(" · ") : "Sin devoluciones en el período";
		},
		heatmapTitle: "Mapa de calor: Producto × Talla",
		heatmapSubtitle: "Visualiza la demanda de tallas por prenda para planificar reposición de inventario.",
		heatmapSearchPlaceholder: "Buscar producto...",
		heatmapTop15: "Top 15",
		heatmapAll: "Todos",
		heatmapProductCol: "Producto",
		heatmapTotalCol: "Total",
		heatmapEmpty: "No se encontraron recomendaciones por producto para este filtro.",
		heatmapLegendLow: "Menor demanda",
		heatmapLegendHigh: "Mayor demanda",
		heatmapTopSizeLabel: "Líder",
		rankingTitle: "Ranking de Productos",
		rankingSubtitle: "Compara pruebas, talla líder, ajuste preferido y conversión por prenda.",
		rankingProduct: "Producto",
		rankingSessions: "Pruebas",
		rankingTopSize: "Talla más pedida",
		rankingPreferredFit: "Ajuste preferido",
		rankingOrdersConv: "Pedidos / Conversión",
		rankingEmpty: "No hay productos probados en este período.",
		audienceTitle: "Perfil del Público",
		audienceSubtitle: (n) =>
			n > 0 ? `Basado en ${n} sesiones con medidas en este período.` : "Sin perfiles de medidas en este período.",
		audienceSizes: "Distribución de tallas",
		audienceFit: "Preferencia de ajuste",
		audienceGender: "Promedios por género",
		genderFemale: "Femenino",
		genderMale: "Masculino",
		avgHeight: "Altura media",
		avgWeight: "Peso medio",
		fitTight: "Ajustado",
		fitRegular: "Regular",
		fitLoose: "Holgado",
		noProfileData: "Sin datos en el período",
		unnamedProduct: "Producto sin título",
	},
};

export function getAnalyticsCopy(locale?: string): AnalyticsCopy {
	const norm = String(locale || "pt-BR").toLowerCase();
	if (norm.startsWith("es")) return COPY.es;
	if (norm.startsWith("en")) return COPY.en;
	return COPY["pt-BR"];
}

export function normalizePeriodDays(raw: string | number): "7" | "30" | "90" {
	const s = String(raw);
	if (s === "7" || s === "30" || s === "90") return s;
	return "30";
}

export function formatFitLabel(
	fit: string | null | undefined,
	fitIndex: number | null | undefined,
	copy: AnalyticsCopy,
): string {
	const norm = String(fit || "").toLowerCase();
	if (norm === "tight" || fitIndex === 0) return copy.fitTight;
	if (norm === "regular" || fitIndex === 1) return copy.fitRegular;
	if (norm === "loose" || fitIndex === 2) return copy.fitLoose;
	return "—";
}

export function formatPercent(value: number | null | undefined, digits = 1): string | null {
	if (value == null || !Number.isFinite(Number(value))) return null;
	const num = Number(value);
	return Number.isInteger(num) ? String(num) : num.toFixed(digits);
}

export function formatAnalyticsCurrency(amount: number | null | undefined, currency = "BRL", locale = "pt-BR"): string {
	const num = Number(amount);
	const safeAmount = Number.isFinite(num) ? num : 0;
	try {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency: currency || "BRL",
			maximumFractionDigits: 2,
		}).format(safeAmount);
	} catch {
		return `${currency || "BRL"} ${safeAmount.toFixed(2)}`;
	}
}

export function getHeatmapCellStyle(count: number, maxCount: number) {
	const safeCount = Number(count) || 0;
	const safeMax = Number(maxCount) || 0;
	if (safeCount <= 0 || safeMax <= 0) {
		return {
			intensity: 0,
			backgroundColor: "#F6F6F7",
			color: "#9CA3AF",
			subColor: "#9CA3AF",
		};
	}
	const intensity = Math.max(0.08, Math.min(1, safeCount / safeMax));
	if (intensity < 0.25) {
		return { intensity, backgroundColor: "#EEF2FF", color: "#312E81", subColor: "#4F46E5" };
	}
	if (intensity < 0.5) {
		return { intensity, backgroundColor: "#C7D2FE", color: "#1E1B4B", subColor: "#3730A3" };
	}
	if (intensity < 0.75) {
		return { intensity, backgroundColor: "#818CF8", color: "#FFFFFF", subColor: "rgba(255,255,255,0.88)" };
	}
	return { intensity, backgroundColor: "#4338CA", color: "#FFFFFF", subColor: "rgba(255,255,255,0.9)" };
}

export function filterHeatmapProducts<
	T extends { productId?: string | null; productTitle?: string | null; productHandle?: string | null },
>(products: T[] | null | undefined, query: string, mode: "top15" | "all" = "top15"): T[] {
	const list = Array.isArray(products) ? products : [];
	const q = String(query || "").trim().toLowerCase();
	const filtered = q
		? list.filter((p) => {
				const title = String(p?.productTitle || "").toLowerCase();
				const handle = String(p?.productHandle || "").toLowerCase();
				const id = String(p?.productId || "").toLowerCase();
				return title.includes(q) || handle.includes(q) || id.includes(q);
			})
		: list;
	return mode === "all" ? filtered : filtered.slice(0, 15);
}

function ProductThumb({ src, alt }: { src?: string | null; alt: string }) {
	if (src) {
		return (
			<img
				src={src}
				alt={alt}
				loading="lazy"
				style={{
					width: 36,
					height: 36,
					borderRadius: 8,
					objectFit: "cover",
					flexShrink: 0,
					backgroundColor: "#F3F4F6",
					border: "1px solid rgba(0,0,0,0.06)",
				}}
			/>
		);
	}
	return (
		<div
			aria-hidden="true"
			style={{
				width: 36,
				height: 36,
				borderRadius: 8,
				flexShrink: 0,
				backgroundColor: "#F3F4F6",
				border: "1px solid rgba(0,0,0,0.06)",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				fontSize: 12,
				fontWeight: 600,
				color: "#6B7280",
			}}
		>
			{(alt || "?").slice(0, 2).toUpperCase()}
		</div>
	);
}

function KpiCard({ label, value, subtext }: { label: string; value: string; subtext: string }) {
	return (
		<div
			style={{
				...cardStyle,
				padding: "16px 18px",
				display: "grid",
				gap: 6,
				minWidth: 0,
			}}
		>
			<span style={{ fontSize: 12, fontWeight: 500, color: "#6B7280" }}>{label}</span>
			<strong style={{ fontSize: 26, fontWeight: 700, color: "#111827", letterSpacing: "-0.02em", lineHeight: 1.15 }}>
				{value}
			</strong>
			<span style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.35 }}>{subtext}</span>
		</div>
	);
}

function MiniBarRow({
	label,
	count,
	percent,
	barColor = "#4F46E5",
}: {
	label: string;
	count: number;
	percent: number;
	barColor?: string;
}) {
	const safePct = Math.max(0, Math.min(100, Number(percent) || 0));
	return (
		<div style={{ display: "grid", gap: 4 }}>
			<div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, gap: 8 }}>
				<span style={{ fontWeight: 600, color: "#1F2937" }}>{label}</span>
				<span style={{ color: "#6B7280" }}>
					{count} ({formatPercent(safePct, 0) ?? "0"}%)
				</span>
			</div>
			<div style={{ height: 6, borderRadius: 999, background: "#F3F4F6", overflow: "hidden" }}>
				<div
					style={{
						height: "100%",
						width: `${safePct}%`,
						borderRadius: 999,
						background: barColor,
						transition: "width 0.25s ease",
					}}
				/>
			</div>
		</div>
	);
}

export function AnalyticsSection({
	data,
	days,
	onChangeDays,
	onReload,
	busy,
}: {
	data: OmafitAnalyticsSummary | null;
	days: string;
	onChangeDays: (days: string) => void;
	onReload: () => Promise<void>;
	busy: boolean;
}) {
	const { locale } = useI18n();
	const copy = useMemo(() => getAnalyticsCopy(locale), [locale]);
	const [heatmapQuery, setHeatmapQuery] = useState("");
	const [heatmapMode, setHeatmapMode] = useState<"top15" | "all">("top15");

	const activePeriod = normalizePeriodDays(days);
	const currency = data?.currency || "BRL";
	const kpis = data?.kpis;
	const totalSessions = kpis?.totalSessions ?? data?.totalSessions ?? 0;
	const recommendationRate = kpis?.recommendationRatePercent ?? data?.quality?.recommendationCoveragePercent ?? null;
	const omafitOrders = kpis?.omafitOrders ?? data?.orderMetrics?.omafitOrdersAfter ?? 0;
	const omafitConversion = kpis?.omafitConversionPercent ?? data?.orderMetrics?.conversionAfter ?? null;
	const omafitRevenue = kpis?.omafitRevenue ?? data?.orderMetrics?.omafitRevenueAfter ?? 0;
	const totalOrders = kpis?.totalOrders ?? data?.orderMetrics?.ordersAfter ?? null;
	const returnsCount = kpis?.returnsCount ?? data?.orderMetrics?.returnsAfter ?? 0;
	const returnsRate = kpis?.returnsRatePercent ?? null;
	const returnsDelta = kpis?.returnsDeltaPercent ?? null;

	const heatmap = data?.productHeatmap || {
		sizes: [],
		maxCount: 0,
		totalRecommendations: 0,
		products: [],
	};
	const visibleHeatmapProducts = useMemo(
		() => filterHeatmapProducts(heatmap.products, heatmapQuery, heatmapMode),
		[heatmap.products, heatmapQuery, heatmapMode],
	);
	const topProducts = Array.isArray(data?.topProducts) ? data.topProducts : [];
	const audience = data?.audienceProfile;

	return (
		<div style={{ display: "grid", gap: 16 }}>
			{/* Header + Filtro 7d / 30d / 90d */}
			<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
					<div style={{ display: "grid", gap: 2 }}>
						<strong style={{ fontSize: 18 }}>{copy.pageTitle}</strong>
						<span style={subtleTextStyle}>{copy.pageSubtitle}</span>
					</div>
					<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
						{(
							[
								{ value: "7", label: copy.period7 },
								{ value: "30", label: copy.period30 },
								{ value: "90", label: copy.period90 },
							] as const
						).map((opt) => (
							<button
								key={opt.value}
								type="button"
								className={
									activePeriod === opt.value
										? "omafit-admin-btn omafit-admin-btn--primary"
										: "omafit-admin-btn omafit-admin-btn--secondary"
								}
								disabled={busy}
								onClick={() => onChangeDays(opt.value)}
							>
								{opt.label}
							</button>
						))}
						<button
							type="button"
							className="omafit-admin-btn omafit-admin-btn--secondary"
							onClick={onReload}
							disabled={busy}
						>
							{busy ? copy.loading : copy.reload}
						</button>
					</div>
				</div>
			</div>

			{data ? (
				<>
					{/* 1. Barra de KPIs */}
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
							gap: 12,
						}}
					>
						<KpiCard
							label={copy.kpiSessions}
							value={String(totalSessions)}
							subtext={copy.kpiSessionsSub(formatPercent(recommendationRate))}
						/>
						<KpiCard
							label={copy.kpiOrders}
							value={String(omafitOrders)}
							subtext={copy.kpiOrdersSub(formatPercent(omafitConversion))}
						/>
						<KpiCard
							label={copy.kpiRevenue}
							value={formatAnalyticsCurrency(omafitRevenue, currency, locale)}
							subtext={copy.kpiRevenueSub(totalOrders)}
						/>
						<KpiCard
							label={copy.kpiReturns}
							value={String(returnsCount)}
							subtext={copy.kpiReturnsSub(
								formatPercent(returnsRate),
								returnsDelta != null ? Number(formatPercent(returnsDelta)) : null,
							)}
						/>
					</div>

					{/* 2. Mapa de calor: Produto × Tamanho */}
					<div style={{ ...cardStyle, display: "grid", gap: 14 }}>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
							<div style={{ display: "grid", gap: 2 }}>
								<strong style={{ fontSize: 16 }}>{copy.heatmapTitle}</strong>
								<span style={{ ...subtleTextStyle, fontSize: 13 }}>{copy.heatmapSubtitle}</span>
							</div>
							<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
								<input
									type="search"
									className="omafit-admin-input"
									value={heatmapQuery}
									onChange={(e) => setHeatmapQuery(e.target.value)}
									placeholder={copy.heatmapSearchPlaceholder}
									style={{ minWidth: 200 }}
								/>
								<button
									type="button"
									className={
										heatmapMode === "top15"
											? "omafit-admin-btn omafit-admin-btn--primary"
											: "omafit-admin-btn omafit-admin-btn--secondary"
									}
									onClick={() => setHeatmapMode("top15")}
								>
									{copy.heatmapTop15}
								</button>
								<button
									type="button"
									className={
										heatmapMode === "all"
											? "omafit-admin-btn omafit-admin-btn--primary"
											: "omafit-admin-btn omafit-admin-btn--secondary"
									}
									onClick={() => setHeatmapMode("all")}
								>
									{copy.heatmapAll} ({heatmap.products?.length || 0})
								</button>
							</div>
						</div>

						{visibleHeatmapProducts.length > 0 && heatmap.sizes?.length > 0 ? (
							<>
								<div style={{ overflowX: "auto", border: "1px solid #E5E7EB", borderRadius: 10 }}>
									<table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, fontSize: 13 }}>
										<thead>
											<tr>
												<th
													style={{
														position: "sticky",
														left: 0,
														zIndex: 2,
														background: "#F9FAFB",
														textAlign: "left",
														padding: "10px 12px",
														borderBottom: "1px solid #E5E7EB",
														fontWeight: 600,
														color: "#374151",
														minWidth: 220,
													}}
												>
													{copy.heatmapProductCol}
												</th>
												{heatmap.sizes.map((size) => (
													<th
														key={size}
														style={{
															background: "#F9FAFB",
															textAlign: "center",
															padding: "10px 8px",
															borderBottom: "1px solid #E5E7EB",
															fontWeight: 600,
															color: "#374151",
															minWidth: 56,
															whiteSpace: "nowrap",
														}}
													>
														{size}
													</th>
												))}
												<th
													style={{
														background: "#F9FAFB",
														textAlign: "right",
														padding: "10px 12px",
														borderBottom: "1px solid #E5E7EB",
														fontWeight: 600,
														color: "#374151",
														whiteSpace: "nowrap",
													}}
												>
													{copy.heatmapTotalCol}
												</th>
											</tr>
										</thead>
										<tbody>
											{visibleHeatmapProducts.map((product) => {
												const title = product.productTitle || product.productHandle || copy.unnamedProduct;
												return (
													<tr key={product.productId || title}>
														<td
															style={{
																position: "sticky",
																left: 0,
																zIndex: 1,
																background: "#FFFFFF",
																padding: "8px 12px",
																borderBottom: "1px solid #F3F4F6",
																verticalAlign: "middle",
															}}
														>
															<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
																<ProductThumb src={product.productImageUrl} alt={title} />
																<div style={{ minWidth: 0 }}>
																	<div
																		title={title}
																		style={{
																			fontWeight: 600,
																			color: "#111827",
																			whiteSpace: "nowrap",
																			overflow: "hidden",
																			textOverflow: "ellipsis",
																			maxWidth: 200,
																		}}
																	>
																		{title}
																	</div>
																	{product.topSize ? (
																		<div style={{ fontSize: 11, color: "#6B7280", marginTop: 2 }}>
																			{copy.heatmapTopSizeLabel}: <strong>{product.topSize}</strong>
																		</div>
																	) : null}
																</div>
															</div>
														</td>
														{heatmap.sizes.map((size) => {
															const cell = product.cells?.[size];
															const count = cell?.count || 0;
															const pct = cell?.percent ?? 0;
															const style = getHeatmapCellStyle(count, heatmap.maxCount);
															return (
																<td
																	key={size}
																	title={`${title} · ${size}: ${count} (${formatPercent(pct, 0) ?? 0}%)`}
																	style={{
																		padding: 4,
																		borderBottom: "1px solid #F3F4F6",
																		textAlign: "center",
																		verticalAlign: "middle",
																	}}
																>
																	<div
																		style={{
																			borderRadius: 6,
																			padding: "6px 4px",
																			backgroundColor: style.backgroundColor,
																			color: style.color,
																			minHeight: 40,
																			display: "flex",
																			flexDirection: "column",
																			alignItems: "center",
																			justifyContent: "center",
																			lineHeight: 1.15,
																		}}
																	>
																		<span style={{ fontWeight: count > 0 ? 700 : 400, fontSize: 12 }}>
																			{count > 0 ? count : "—"}
																		</span>
																		{count > 0 ? (
																			<span style={{ fontSize: 10, color: style.subColor, marginTop: 2 }}>
																				{formatPercent(pct, 0) ?? "0"}%
																			</span>
																		) : null}
																	</div>
																</td>
															);
														})}
														<td
															style={{
																padding: "8px 12px",
																borderBottom: "1px solid #F3F4F6",
																textAlign: "right",
																fontWeight: 600,
																color: "#111827",
																whiteSpace: "nowrap",
															}}
														>
															{product.totalRecommendations ?? product.totalSessions ?? 0}
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										justifyContent: "flex-end",
										gap: 6,
										fontSize: 11,
										color: "#6B7280",
									}}
								>
									<span>{copy.heatmapLegendLow}</span>
									{["#F6F6F7", "#EEF2FF", "#C7D2FE", "#818CF8", "#4338CA"].map((hex) => (
										<span
											key={hex}
											style={{
												width: 14,
												height: 14,
												borderRadius: 3,
												backgroundColor: hex,
												border: "1px solid rgba(0,0,0,0.06)",
												display: "inline-block",
											}}
										/>
									))}
									<span>{copy.heatmapLegendHigh}</span>
								</div>
							</>
						) : (
							<span style={subtleTextStyle}>{copy.heatmapEmpty}</span>
						)}
					</div>

					{/* 3. Ranking de Produtos */}
					<div style={{ ...cardStyle, display: "grid", gap: 12 }}>
						<div style={{ display: "grid", gap: 2 }}>
							<strong style={{ fontSize: 16 }}>{copy.rankingTitle}</strong>
							<span style={{ ...subtleTextStyle, fontSize: 13 }}>{copy.rankingSubtitle}</span>
						</div>

						{topProducts.length > 0 ? (
							<div style={{ overflowX: "auto" }}>
								<table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
									<thead>
										<tr style={{ borderBottom: "1px solid #E5E7EB", color: "#6B7280", textAlign: "left" }}>
											<th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingProduct}</th>
											<th style={{ padding: "8px 10px", fontWeight: 600, textAlign: "right" }}>{copy.rankingSessions}</th>
											<th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingTopSize}</th>
											<th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingPreferredFit}</th>
											<th style={{ padding: "8px 10px", fontWeight: 600, textAlign: "right" }}>{copy.rankingOrdersConv}</th>
										</tr>
									</thead>
									<tbody>
										{topProducts.map((item) => {
											const title = item.productTitle || item.productHandle || copy.unnamedProduct;
											const convStr = formatPercent(item.conversionPercent);
											return (
												<tr key={item.productId || title} style={{ borderBottom: "1px solid #F3F4F6" }}>
													<td style={{ padding: "10px 10px" }}>
														<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
															<ProductThumb src={item.productImageUrl} alt={title} />
															<span style={{ fontWeight: 600, color: "#111827" }}>{title}</span>
														</div>
													</td>
													<td style={{ padding: "10px 10px", textAlign: "right", fontWeight: 600, color: "#111827" }}>
														{item.sessions ?? 0}
													</td>
													<td style={{ padding: "10px 10px", color: "#374151" }}>
														{item.topSize ? (
															<span>
																<strong>{item.topSize}</strong>
																{item.topSizePercent != null ? ` (${formatPercent(item.topSizePercent, 0)}%)` : ""}
															</span>
														) : (
															"—"
														)}
													</td>
													<td style={{ padding: "10px 10px", color: "#374151" }}>
														{formatFitLabel(item.preferredFit, item.preferredFitIndex, copy)}
													</td>
													<td style={{ padding: "10px 10px", textAlign: "right", color: "#374151" }}>
														{item.orders != null ? (
															<span>
																<strong>{item.orders}</strong>
																{convStr != null ? ` (${convStr}%)` : ""}
															</span>
														) : (
															"—"
														)}
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						) : (
							<span style={subtleTextStyle}>{copy.rankingEmpty}</span>
						)}
					</div>

					{/* 4. Perfil do Público (1 bloco compacto) */}
					<div style={{ ...cardStyle, display: "grid", gap: 14 }}>
						<div style={{ display: "grid", gap: 2 }}>
							<strong style={{ fontSize: 16 }}>{copy.audienceTitle}</strong>
							<span style={{ ...subtleTextStyle, fontSize: 13 }}>
								{copy.audienceSubtitle(audience?.totalWithProfile ?? 0)}
							</span>
						</div>

						<div
							style={{
								display: "grid",
								gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
								gap: 20,
							}}
						>
							<div style={{ display: "grid", gap: 10, alignContent: "start" }}>
								<span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceSizes}</span>
								{audience?.sizeDistribution?.length ? (
									audience.sizeDistribution.slice(0, 8).map((row) => (
										<MiniBarRow key={row.size} label={row.size} count={row.count} percent={row.percent} />
									))
								) : data.sizeDistribution?.length ? (
									data.sizeDistribution.slice(0, 8).map((row) => (
										<MiniBarRow key={row.size} label={row.size} count={row.count} percent={row.percent} />
									))
								) : (
									<span style={{ fontSize: 12, color: "#6B7280" }}>{copy.noProfileData}</span>
								)}
							</div>

							<div style={{ display: "grid", gap: 10, alignContent: "start" }}>
								<span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceFit}</span>
								{audience?.fitPreferenceDistribution?.length ? (
									audience.fitPreferenceDistribution.map((row) => (
										<MiniBarRow
											key={row.fit || String(row.fitIndex)}
											label={formatFitLabel(row.fit, row.fitIndex, copy)}
											count={row.count}
											percent={row.percent}
											barColor="#0EA5E9"
										/>
									))
								) : (
									<span style={{ fontSize: 12, color: "#6B7280" }}>{copy.noProfileData}</span>
								)}
							</div>

							<div style={{ display: "grid", gap: 10, alignContent: "start" }}>
								<span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceGender}</span>
								{[
									{
										key: "female",
										label: copy.genderFemale,
										stats: audience?.byGender?.female ?? {
											count: 0,
											percent: 0,
											avgHeightCm: data.avgByGender?.female?.height ?? null,
											avgWeightKg: data.avgByGender?.female?.weight ?? null,
										},
									},
									{
										key: "male",
										label: copy.genderMale,
										stats: audience?.byGender?.male ?? {
											count: 0,
											percent: 0,
											avgHeightCm: data.avgByGender?.male?.height ?? null,
											avgWeightKg: data.avgByGender?.male?.weight ?? null,
										},
									},
								].map(({ key, label, stats }) => (
									<div
										key={key}
										style={{
											padding: "10px 12px",
											borderRadius: 10,
											background: "#F9FAFB",
											border: "1px solid #F3F4F6",
											display: "grid",
											gap: 4,
										}}
									>
										<div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
											<strong style={{ color: "#111827" }}>{label}</strong>
											<span style={{ color: "#6B7280" }}>
												{stats?.count ?? 0} ({formatPercent(stats?.percent ?? 0, 0) ?? "0"}%)
											</span>
										</div>
										<div style={{ fontSize: 12, color: "#4B5563" }}>
											{copy.avgHeight}:{" "}
											<strong>{stats?.avgHeightCm != null ? `${Math.round(stats.avgHeightCm)} cm` : "—"}</strong>
											{" · "}
											{copy.avgWeight}:{" "}
											<strong>{stats?.avgWeightKg != null ? `${Math.round(stats.avgWeightKg)} kg` : "—"}</strong>
										</div>
									</div>
								))}
							</div>
						</div>
					</div>
				</>
			) : (
				<div style={cardStyle}>{copy.noData}</div>
			)}
		</div>
	);
}
