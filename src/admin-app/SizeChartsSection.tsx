import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "./i18n";
import {
	type GenderKey,
	type ScopedChartsState,
	DEFAULT_REFS,
	chartsFromApiRows,
	chartsToApiRows,
	createEmptyCollectionCharts,
	getDefaultSizesForRefs,
	getExpectedMeasurementCount,
	getMeasurementRefsForCollectionType,
	isFootwearCollectionType,
	normalizeGenderScope,
	normalizeMeasurementRefsForType,
} from "./sizeChartModel";
import { findSuspiciouslySmallCircumferences } from "./sizeChartMeasurementWarning";
import {
	Badge,
	Banner,
	BlockStack,
	Box,
	Button,
	Card,
	Checkbox,
	Divider,
	InlineGrid,
	InlineStack,
	Layout,
	List,
	Page,
	Select,
	Spinner,
	Tabs,
	Text,
	TextField,
} from "@shopify/polaris";
import type { OmafitCollection, OmafitProduct, OmafitSizeChart } from "../shared/models";
import { authorizedFetch } from "./adminFetch";

type SizeChartsSectionProps = {
	collections: OmafitCollection[];
	withStoreQuery: (path: string) => string;
	onNotice: (message: string) => void;
	onError: (message: string | null) => void;
};

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
	const response = await authorizedFetch(url, options);
	const text = await response.text();
	const payload = text ? JSON.parse(text) : {};
	if (!response.ok) {
		throw new Error(payload.error || payload.message || "Request failed");
	}
	return payload as T;
}

export function SizeChartsSection({
	collections,
	withStoreQuery,
	onNotice,
	onError,
}: SizeChartsSectionProps) {
	const { t } = useI18n();
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [charts, setCharts] = useState<ScopedChartsState>({ collection: {}, product: {} });
	const [selectedScopeTab, setSelectedScopeTab] = useState(0);
	const [selectedCollectionIndex, setSelectedCollectionIndex] = useState(0);
	const [selectedProductIndex, setSelectedProductIndex] = useState(0);
	const [selectedGenderTab, setSelectedGenderTab] = useState(0);
	const [productsLoading, setProductsLoading] = useState(false);
	const [productsError, setProductsError] = useState<string | null>(null);
	const [products, setProducts] = useState<OmafitProduct[]>([]);
	const [collectionSearch, setCollectionSearch] = useState("");
	const [productSearch, setProductSearch] = useState("");

	const collectionHandles = useMemo(() => ["", ...collections.map((c) => c.handle)], [collections]);
	const productHandles = useMemo(
		() => products.map((p) => p.handle).filter(Boolean),
		[products],
	);
	const selectedScope = selectedScopeTab === 1 ? "product" : "collection";
	const selectedCollectionHandle = collectionHandles[selectedCollectionIndex] ?? "";
	const selectedProductHandle = productHandles[selectedProductIndex] ?? "";
	const selectedHandle =
		selectedScope === "product" ? selectedProductHandle : selectedCollectionHandle;

	const loadSizeCharts = useCallback(async () => {
		const data = await fetchJson<{ charts: OmafitSizeChart[] }>(
			withStoreQuery("/api/size-charts"),
		);
		setCharts(chartsFromApiRows(data.charts || []));
	}, [withStoreQuery]);

	const loadProducts = useCallback(async () => {
		try {
			setProductsLoading(true);
			setProductsError(null);
			const data = await fetchJson<{ products: OmafitProduct[] }>(
				withStoreQuery("/api/products"),
			);
			setProducts(
				(data.products || [])
					.filter((item) => item?.handle)
					.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""))),
			);
		} catch {
			setProductsError(t("sizeChart.errorLoadProducts"));
		} finally {
			setProductsLoading(false);
		}
	}, [t, withStoreQuery]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		Promise.all([loadSizeCharts(), loadProducts()])
			.catch(() => {
				if (!cancelled) onError(t("feedback.error"));
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [loadProducts, loadSizeCharts, onError, t]);

	const getScopeCharts = useCallback(
		(scope = selectedScope) => charts[scope] || {},
		[charts, selectedScope],
	);

	const getChart = useCallback(
		(handle: string, gender: GenderKey, scope = selectedScope) => {
			const coll = getScopeCharts(scope)[handle];
			const collectionType = coll?.collectionType ?? "upper";
			const fallback = {
				enabled: false,
				measurementRefs: getMeasurementRefsForCollectionType(collectionType),
				sizes: [],
			};
			if (!coll) return fallback;
			const chart = coll[gender];
			if (!chart) return fallback;
			return {
				...chart,
				measurementRefs: normalizeMeasurementRefsForType(
					chart.measurementRefs,
					collectionType,
				),
			};
		},
		[getScopeCharts, selectedScope],
	);

	const getCollectionType = useCallback(
		(handle: string, scope = selectedScope) => {
			const type = getScopeCharts(scope)[handle]?.collectionType;
			return type === "upper" || type === "lower" || type === "full" || type === "footwear"
				? type
				: "upper";
		},
		[getScopeCharts, selectedScope],
	);

	const setCollectionType = useCallback(
		(handle: string, collectionType: OmafitSizeChart["collection_type"], scope = selectedScope) => {
			setCharts((prev) => {
				const next = { ...prev, [scope]: { ...(prev[scope] || {}) } };
				if (!next[scope][handle]) next[scope][handle] = createEmptyCollectionCharts();
				const nextMeasurementRefs = getMeasurementRefsForCollectionType(collectionType);
				const nextElasticity = isFootwearCollectionType(collectionType)
					? ""
					: next[scope][handle].collectionElasticity || "structured";
				const remapChart = (chart = { enabled: false, measurementRefs: nextMeasurementRefs, sizes: [] }) => ({
					...chart,
					measurementRefs: nextMeasurementRefs,
					sizes: (chart.sizes || []).map((row) => {
						const mapped: Record<string, string> = { size: row?.size ?? "" };
						for (const key of nextMeasurementRefs) mapped[key] = row?.[key] ?? "";
						return mapped;
					}),
				});
				next[scope][handle] = {
					...next[scope][handle],
					collectionType,
					collectionElasticity: nextElasticity,
					male: remapChart(next[scope][handle].male),
					female: remapChart(next[scope][handle].female),
					unisex: remapChart(next[scope][handle].unisex),
				};
				return next;
			});
		},
		[selectedScope],
	);

	const getCollectionElasticity = useCallback(
		(handle: string, scope = selectedScope) => {
			if (isFootwearCollectionType(getCollectionType(handle, scope))) return "";
			const elasticity = getScopeCharts(scope)[handle]?.collectionElasticity;
			return elasticity === "structured" ||
				elasticity === "light_flex" ||
				elasticity === "flexible" ||
				elasticity === "high_elasticity"
				? elasticity
				: "structured";
		},
		[getCollectionType, getScopeCharts, selectedScope],
	);

	const setCollectionElasticity = useCallback(
		(
			handle: string,
			collectionElasticity: OmafitSizeChart["collection_elasticity"],
			scope = selectedScope,
		) => {
			setCharts((prev) => {
				const next = { ...prev, [scope]: { ...(prev[scope] || {}) } };
				if (!next[scope][handle]) next[scope][handle] = createEmptyCollectionCharts();
				next[scope][handle] = { ...next[scope][handle], collectionElasticity };
				return next;
			});
		},
		[selectedScope],
	);

	const getGenderScope = useCallback(
		(handle: string, scope = selectedScope) =>
			normalizeGenderScope(getScopeCharts(scope)[handle]?.genderScope),
		[getScopeCharts, selectedScope],
	);

	const setGenderScope = useCallback(
		(handle: string, value: string, scope = selectedScope) => {
			const next = normalizeGenderScope(value);
			setCharts((prev) => {
				const updated = { ...prev, [scope]: { ...(prev[scope] || {}) } };
				if (!updated[scope][handle]) updated[scope][handle] = createEmptyCollectionCharts();
				updated[scope][handle] = { ...updated[scope][handle], genderScope: next };
				return updated;
			});
		},
		[selectedScope],
	);

	const setChart = useCallback(
		(
			handle: string,
			gender: GenderKey,
			updater: (current: ReturnType<typeof getChart>) => ReturnType<typeof getChart>,
			scope = selectedScope,
		) => {
			setCharts((prev) => {
				const next = { ...prev, [scope]: { ...(prev[scope] || {}) } };
				if (!next[scope][handle]) next[scope][handle] = createEmptyCollectionCharts();
				next[scope][handle] = {
					...next[scope][handle],
					[gender]: updater(next[scope][handle][gender] || getChart(handle, gender, scope)),
				};
				return next;
			});
		},
		[getChart, selectedScope],
	);

	const selectedGenderScope = getGenderScope(selectedHandle);
	const visibleGenderOptions = useMemo(() => {
		const all = [
			{ label: t("sizeChart.genderMale"), value: "male" as GenderKey },
			{ label: t("sizeChart.genderFemale"), value: "female" as GenderKey },
			{ label: t("sizeChart.genderUnisex"), value: "unisex" as GenderKey },
		];
		if (selectedGenderScope === "male") return all.filter((o) => o.value === "male");
		if (selectedGenderScope === "female") return all.filter((o) => o.value === "female");
		return all;
	}, [selectedGenderScope, t]);

	const visibleGenderTab = Math.min(selectedGenderTab, Math.max(0, visibleGenderOptions.length - 1));
	const currentGender = visibleGenderOptions[visibleGenderTab]?.value ?? "male";
	const selectedCollectionType = getCollectionType(selectedHandle);
	const isFootwearSelected = isFootwearCollectionType(selectedCollectionType);
	const currentChart = getChart(selectedHandle, currentGender);
	const smallMeasurementFindings =
		currentChart.enabled && !isFootwearSelected
			? findSuspiciouslySmallCircumferences([currentChart])
			: [];
	const selectedDisplayLabel =
		selectedScope === "product"
			? products[selectedProductIndex]?.title || selectedHandle || t("sizeChart.product")
			: selectedCollectionHandle
				? collections.find((c) => c.handle === selectedCollectionHandle)?.title ||
					selectedCollectionHandle
				: t("sizeChart.defaultCollection");

	useEffect(() => {
		if (selectedGenderTab > visibleGenderOptions.length - 1) setSelectedGenderTab(0);
	}, [visibleGenderOptions.length, selectedGenderTab]);

	const saveSizeCharts = async () => {
		try {
			setSaving(true);
			onError(null);
			await fetchJson(withStoreQuery("/api/size-charts"), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ charts: chartsToApiRows(charts) }),
			});
			await loadSizeCharts();
			onNotice(t("sizeChart.saved"));
		} catch (err) {
			onError(err instanceof Error ? err.message : t("sizeChart.errorSave"));
		} finally {
			setSaving(false);
		}
	};

	const collectionOptions = collectionHandles.map((handle, idx) => {
		const label =
			handle === ""
				? t("sizeChart.defaultCollection")
				: collections[idx - 1]?.title || handle;
		return { label, value: idx, searchable: `${label} ${handle}`.toLowerCase() };
	});

	const productOptions = productHandles.map((handle, idx) => {
		const title = products[idx]?.title || "";
		const label = title ? `${title} (${handle})` : handle;
		return { label, value: idx, searchable: `${title} ${handle}`.toLowerCase() };
	});

	const filteredCollectionOptions = collectionSearch.trim()
		? collectionOptions.filter((opt) =>
				opt.searchable.includes(collectionSearch.trim().toLowerCase()),
			)
		: collectionOptions;

	const filteredProductOptions = productSearch.trim()
		? productOptions.filter((opt) =>
				opt.searchable.includes(productSearch.trim().toLowerCase()),
			)
		: productOptions;

	if (loading) {
		return (
			<Page title={t("sizeChart.title")} subtitle={t("sizeChart.subtitle")}>
				<Card>
					<InlineStack gap="300" blockAlign="center">
						<Spinner size="small" />
						<Text as="p" variant="bodyMd">
							{t("sizeChart.loadingTables")}
						</Text>
					</InlineStack>
				</Card>
			</Page>
		);
	}

	const scopeTabs = [
		{ id: "collection", content: t("sizeChart.configureByCollection") },
		{ id: "product", content: t("sizeChart.configureByProduct") },
	];

	const genderTabs = visibleGenderOptions.map((opt) => ({
		id: `gender-${opt.value}`,
		content: opt.label,
	}));

	const measureOptions = [
		{ value: "peito", label: t("sizeChart.measureChest") },
		{ value: "cintura", label: t("sizeChart.measureWaist") },
		{ value: "quadril", label: t("sizeChart.measureHip") },
		{ value: "comprimento", label: t("sizeChart.measureLength") },
		{ value: "tornozelo", label: t("sizeChart.measureAnkle") },
	];

	return (
		<Page
			title={t("sizeChart.title")}
			subtitle={t("sizeChart.subtitle")}
			primaryAction={{
				content: saving ? t("common.loading") : t("sizeChart.saveTables"),
				onAction: () => void saveSizeCharts(),
				loading: saving,
			}}
		>
			<Layout>
				<Layout.Section>
					<Card>
						<BlockStack gap="500">
							<BlockStack gap="200">
								<Text as="h2" variant="headingMd">
									{t("sizeChart.configureSizeTables")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("sizeChart.configureHelp")}
								</Text>
							</BlockStack>

							<Tabs tabs={scopeTabs} selected={selectedScopeTab} onSelect={setSelectedScopeTab}>
								<Box paddingBlockStart="400">
									{selectedScope === "product" ? (
										<BlockStack gap="300">
											{productsLoading ? (
												<InlineStack gap="200" blockAlign="center">
													<Spinner size="small" />
													<Text as="span" variant="bodySm" tone="subdued">
														{t("sizeChart.loadingProducts")}
													</Text>
												</InlineStack>
											) : null}
											{productsError ? (
												<Banner tone="critical">
													<p>{productsError}</p>
												</Banner>
											) : null}
											<TextField
												label={t("sizeChart.product")}
												value={productSearch}
												placeholder={t("sizeChart.searchProductPlaceholder")}
												onChange={setProductSearch}
												onFocus={() => setProductSearch("")}
												clearButton
												onClearButtonClick={() => setProductSearch("")}
												disabled={productHandles.length === 0}
												autoComplete="off"
											/>
											{productHandles.length === 0 ? (
												<Text as="p" variant="bodySm" tone="subdued">
													{t("sizeChart.noProductsFound")}
												</Text>
											) : (
												<div
													style={{
														maxHeight: 220,
														overflowY: "auto",
														border: "1px solid #E1E3E5",
														borderRadius: 8,
													}}
												>
													{(productSearch.trim() ? filteredProductOptions : productOptions).map((opt) => (
														<button
															key={opt.value}
															type="button"
															onClick={() => {
																setSelectedProductIndex(opt.value);
																setProductSearch("");
															}}
															style={{
																width: "100%",
																textAlign: "left",
																padding: "10px 12px",
																border: "none",
																borderBottom: "1px solid #F1F2F4",
																cursor: "pointer",
																fontSize: 13,
																fontWeight: selectedProductIndex === opt.value ? 600 : 400,
																background:
																	selectedProductIndex === opt.value ? "#F1F2F4" : "#FFFFFF",
																color: "#202223",
															}}
														>
															{opt.label}
														</button>
													))}
													{productSearch.trim() && filteredProductOptions.length === 0 ? (
														<Box padding="300">
															<Text as="p" variant="bodySm" tone="subdued">
																{t("sizeChart.noProductsMatchSearch")}
															</Text>
														</Box>
													) : null}
												</div>
											)}
										</BlockStack>
									) : (
										<BlockStack gap="300">
											<TextField
												label={t("sizeChart.collection")}
												value={collectionSearch}
												placeholder={t("sizeChart.searchCollectionPlaceholder")}
												onChange={setCollectionSearch}
												onFocus={() => setCollectionSearch("")}
												clearButton
												onClearButtonClick={() => setCollectionSearch("")}
												autoComplete="off"
											/>
											<div
												style={{
													maxHeight: 220,
													overflowY: "auto",
													border: "1px solid #E1E3E5",
													borderRadius: 8,
												}}
											>
												{(collectionSearch.trim() ? filteredCollectionOptions : collectionOptions).map(
													(opt) => (
														<button
															key={opt.value}
															type="button"
															onClick={() => {
																setSelectedCollectionIndex(opt.value);
																setCollectionSearch("");
															}}
															style={{
																width: "100%",
																textAlign: "left",
																padding: "10px 12px",
																border: "none",
																borderBottom: "1px solid #F1F2F4",
																cursor: "pointer",
																fontSize: 13,
																fontWeight: selectedCollectionIndex === opt.value ? 600 : 400,
																background:
																	selectedCollectionIndex === opt.value ? "#F1F2F4" : "#FFFFFF",
																color: "#202223",
															}}
														>
															{opt.label}
														</button>
													),
												)}
												{collectionSearch.trim() && filteredCollectionOptions.length === 0 ? (
													<Box padding="300">
														<Text as="p" variant="bodySm" tone="subdued">
															{t("sizeChart.noCollectionsMatchSearch")}
														</Text>
													</Box>
												) : null}
											</div>
										</BlockStack>
									)}
								</Box>
							</Tabs>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("sizeChart.genderScopeTitle")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("sizeChart.genderScopeHelp")}
								</Text>
								{(
									[
										["both", t("sizeChart.genderScopeBoth")],
										["male", t("sizeChart.genderScopeMale")],
										["female", t("sizeChart.genderScopeFemale")],
									] as const
								).map(([value, label]) => (
									<Checkbox
										key={value}
										label={label}
										checked={selectedGenderScope === value}
										onChange={(checked) => checked && setGenderScope(selectedHandle, value)}
									/>
								))}
							</BlockStack>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("sizeChart.collectionTypeTitle")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("sizeChart.selectOneOption")}
								</Text>
								{(
									[
										["upper", t("sizeChart.collectionTypeUpper")],
										["lower", t("sizeChart.collectionTypeLower")],
										["full", t("sizeChart.collectionTypeFull")],
										["footwear", t("sizeChart.collectionTypeFootwear")],
									] as const
								).map(([value, label]) => (
									<Checkbox
										key={value}
										label={label}
										checked={selectedCollectionType === value}
										onChange={(checked) => checked && setCollectionType(selectedHandle, value)}
									/>
								))}
							</BlockStack>

							{!isFootwearSelected ? (
								<>
									<Divider />
									<BlockStack gap="200">
										<Text as="span" variant="bodyMd" fontWeight="semibold">
											{t("sizeChart.collectionElasticityTitle")}
										</Text>
										<Text as="p" variant="bodySm" tone="subdued">
											{t("sizeChart.selectOneOption")}
										</Text>
										{(
											[
												["structured", t("sizeChart.collectionElasticityStructured")],
												["light_flex", t("sizeChart.collectionElasticityLightFlex")],
												["flexible", t("sizeChart.collectionElasticityFlexible")],
												["high_elasticity", t("sizeChart.collectionElasticityHighElasticity")],
											] as const
										).map(([value, label]) => (
											<Checkbox
												key={value}
												label={label}
												checked={getCollectionElasticity(selectedHandle) === value}
												onChange={(checked) =>
													checked && setCollectionElasticity(selectedHandle, value)
												}
											/>
										))}
									</BlockStack>
								</>
							) : null}

							<Divider />

							<InlineStack align="space-between" blockAlign="center" wrap>
								<Text as="h3" variant="headingMd">
									{`${t("sizeChart.table")} ${visibleGenderOptions[visibleGenderTab]?.label || ""} · ${selectedDisplayLabel}`}
								</Text>
								<Badge tone={currentChart.enabled ? "success" : undefined}>
									{currentChart.enabled ? t("common.active") : t("common.inactive")}
								</Badge>
							</InlineStack>

							<Tabs tabs={genderTabs} selected={visibleGenderTab} onSelect={setSelectedGenderTab}>
								<Box paddingBlockStart="400">
									<Box background="bg-surface-secondary" padding="400" borderRadius="200">
										<BlockStack gap="400">
											<InlineStack align="space-between" blockAlign="center" wrap>
												<Text as="h4" variant="headingSm">
													{t("sizeChart.measureRefs")}
												</Text>
												<Button
													variant={currentChart.enabled ? "secondary" : "primary"}
													onClick={() =>
														setChart(selectedHandle, currentGender, (c) => ({
															...c,
															enabled: !c.enabled,
															sizes: !c.enabled ? c.sizes : [],
														}))
													}
												>
													{currentChart.enabled
														? t("sizeChart.disableTable")
														: t("sizeChart.enableTable")}
												</Button>
											</InlineStack>

											{currentChart.enabled ? (
												<>
													{isFootwearSelected ? (
														<Text as="p" variant="bodyMd">
															{t("sizeChart.measureFootSize")}
														</Text>
													) : (
														<InlineGrid columns={{ xs: 1, sm: 3 }} gap="300">
															{[0, 1, 2].map((index) => (
																<Select
																	key={index}
																	label={t("sizeChart.measureN", { n: String(index + 1) })}
																	options={measureOptions}
																	value={currentChart.measurementRefs[index] ?? DEFAULT_REFS[index]}
																	onChange={(value) => {
																		const refs = [...currentChart.measurementRefs];
																		const oldKey = refs[index];
																		if (refs[index] === value) return;
																		const otherIndex = refs.findIndex(
																			(r, i) => i !== index && r === value,
																		);
																		const isSwap = otherIndex >= 0;
																		if (isSwap) refs[otherIndex] = oldKey;
																		refs[index] = value;
																		setChart(selectedHandle, currentGender, (c) => ({
																			...c,
																			measurementRefs: refs,
																			sizes: c.sizes.map((row) => {
																				const next: Record<string, string> = { size: row.size };
																				for (const key of refs) {
																					if (key === value) next[key] = row[oldKey] ?? "";
																					else if (key === oldKey && isSwap) next[key] = row[value] ?? "";
																					else next[key] = row[key] ?? "";
																				}
																				return next;
																			}),
																		}));
																	}}
																/>
															))}
														</InlineGrid>
													)}

													{smallMeasurementFindings.length > 0 ? (
														<Banner tone="warning" title={t("sizeChart.smallMeasureTitle")}>
															<Text as="p" variant="bodyMd">
																{t("sizeChart.smallMeasureBody", {
																	details: smallMeasurementFindings
																		.map((f) => {
																			const measure = t(
																				f.kind === "chest"
																					? "sizeChart.smallMeasureChest"
																					: f.kind === "waist"
																						? "sizeChart.smallMeasureWaist"
																						: "sizeChart.smallMeasureHip",
																			);
																			const value = String(f.value).replace(".", ",");
																			return f.size
																				? t("sizeChart.smallMeasureItem", { measure, value, size: f.size })
																				: t("sizeChart.smallMeasureItemNoSize", { measure, value });
																		})
																		.join("; "),
																})}
															</Text>
														</Banner>
													) : null}
													{currentChart.sizes.length === 0 ? (
														<BlockStack gap="200" inlineAlign="center">
															<Text as="p" variant="bodySm" tone="subdued">
																{t("sizeChart.noSizes")}
															</Text>
															<Button
																onClick={() =>
																	setChart(selectedHandle, currentGender, (c) => ({
																		...c,
																		enabled: true,
																		sizes: [...c.sizes, getDefaultSizesForRefs(c.measurementRefs)],
																	}))
																}
															>
																{t("sizeChart.addFirstSize")}
															</Button>
														</BlockStack>
													) : (
														<BlockStack gap="300">
															{currentChart.sizes.map((row, index) => (
																<Card key={`size-row-${index}`}>
																	<BlockStack gap="300">
																		<InlineStack align="space-between" blockAlign="center">
																			<Text as="span" variant="bodyMd" fontWeight="semibold">
																				{t("sizeChart.sizeN", { n: String(index + 1) })}
																			</Text>
																			<Button
																				tone="critical"
																				variant="plain"
																				onClick={() =>
																					setChart(selectedHandle, currentGender, (c) => ({
																						...c,
																						sizes: c.sizes.filter((_, i) => i !== index),
																					}))
																				}
																			>
																				{t("common.remove")}
																			</Button>
																		</InlineStack>
																		<InlineGrid
																			columns={{ xs: 1, sm: Math.min(4, currentChart.measurementRefs.length + 1) as 1 | 2 | 3 | 4 }}
																			gap="300"
																		>
																			<TextField
																				label={t("sizeChart.size")}
																				value={row.size ?? ""}
																				placeholder={t("sizeChart.placeholderSize")}
																				onChange={(value) =>
																					setChart(selectedHandle, currentGender, (c) => ({
																						...c,
																						sizes: c.sizes.map((r, i) =>
																							i === index ? { ...r, size: value } : r,
																						),
																					}))
																				}
																				autoComplete="off"
																			/>
																			{currentChart.measurementRefs.map((key) => {
																				const labelKey =
																					key === "peito"
																						? "sizeChart.measureChest"
																						: key === "cintura"
																							? "sizeChart.measureWaist"
																							: key === "quadril"
																								? "sizeChart.measureHip"
																								: key === "comprimento"
																									? "sizeChart.measureLength"
																									: key === "tornozelo"
																										? "sizeChart.measureAnkle"
																										: "sizeChart.measureFootSize";
																				return (
																					<TextField
																						key={key}
																						label={t(labelKey)}
																						type="number"
																						value={String(row[key] ?? "")}
																						onChange={(value) =>
																							setChart(selectedHandle, currentGender, (c) => ({
																								...c,
																								sizes: c.sizes.map((r, i) =>
																									i === index ? { ...r, [key]: value } : r,
																								),
																							}))
																						}
																						autoComplete="off"
																					/>
																				);
																			})}
																		</InlineGrid>
																	</BlockStack>
																</Card>
															))}
															<div>
																<Button
																	onClick={() =>
																		setChart(selectedHandle, currentGender, (c) => ({
																			...c,
																			enabled: true,
																			sizes: [...c.sizes, getDefaultSizesForRefs(c.measurementRefs)],
																		}))
																	}
																>
																	{t("sizeChart.addSize")}
																</Button>
															</div>
														</BlockStack>
													)}
												</>
											) : (
												<Text as="p" variant="bodySm" tone="subdued">
													{t("sizeChart.tableDisabledHint")}
												</Text>
											)}
										</BlockStack>
									</Box>
								</Box>
							</Tabs>

							<InlineStack align="end">
								<Button variant="primary" onClick={() => void saveSizeCharts()} loading={saving}>
									{saving ? t("common.loading") : t("sizeChart.saveTables")}
								</Button>
							</InlineStack>
						</BlockStack>
					</Card>
				</Layout.Section>

				<Layout.Section>
					<Card>
						<BlockStack gap="300">
							<Text as="h2" variant="headingMd">
								{t("sizeChart.howItWorks")}
							</Text>
							<List>
								<List.Item>{t("sizeChart.howBullet1")}</List.Item>
								<List.Item>{t("sizeChart.howBullet2")}</List.Item>
								<List.Item>{t("sizeChart.howBullet3")}</List.Item>
								<List.Item>{t("sizeChart.howBullet4")}</List.Item>
							</List>
						</BlockStack>
					</Card>
				</Layout.Section>
			</Layout>
		</Page>
	);
}
