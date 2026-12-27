import {
	Badge,
	BlockStack,
	Box,
	Button,
	Card,
	Checkbox,
	Divider,
	InlineStack,
	Layout,
	Page,
	RadioButton,
	RangeSlider,
	Text,
	TextField,
} from "@shopify/polaris";
import { useEffect, useRef } from "react";
import { hasGrowthPlusPlan } from "../../lib/billing-growth-plus.js";
import { normalizeCategoryToken } from "../shared/categoryExclusion";
import type { OmafitCollection, OmafitWidgetConfig } from "../shared/models";
import { useI18n } from "./i18n";

type WidgetSectionProps = {
	config: OmafitWidgetConfig;
	collections: OmafitCollection[];
	currentPlan: string;
	onChange: (next: OmafitWidgetConfig) => void;
	onSave: () => Promise<void>;
	onUploadLogo: (file: File) => Promise<void>;
	onUploadHeroBackground: (file: File) => Promise<void>;
	busy: boolean;
	logoUploading: boolean;
	heroUploading: boolean;
};

export function WidgetSection({
	config,
	collections,
	currentPlan,
	onChange,
	onSave,
	onUploadLogo,
	onUploadHeroBackground,
	busy,
	logoUploading,
	heroUploading,
}: WidgetSectionProps) {
	const { t } = useI18n();
	const heroFileRef = useRef<HTMLInputElement>(null);
	const logoFileRef = useRef<HTMLInputElement>(null);
	const hasHeroLayoutAccess = hasGrowthPlusPlan(currentPlan);
	const hasStylistConsultantAccess = hasGrowthPlusPlan(currentPlan);
	const previewRadius = Number.isFinite(Number(config.cta_button_border_radius))
		? Math.max(0, Math.min(40, Number(config.cta_button_border_radius)))
		: 40;
	const previewText = config.link_text || t("widget.defaultLinkText");

	useEffect(() => {
		if (typeof document === "undefined" || config.font_mode !== "omafit")
			return;
		const linkId = "omafit-admin-preview-font-plus-jakarta-sans";
		if (document.getElementById(linkId)) return;
		const linkEl = document.createElement("link");
		linkEl.id = linkId;
		linkEl.rel = "stylesheet";
		linkEl.href =
			"https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap";
		document.head.appendChild(linkEl);
	}, [config.font_mode]);

	const previewFontFamily =
		config.font_mode === "omafit"
			? "'Plus Jakarta Sans', sans-serif"
			: "inherit";
	const previewColor = config.primary_color || "#810707";
	const isButton = config.cta_type === "button";

	return (
		<Page
			title={t("widget.title")}
			subtitle={t("widget.subtitle")}
			primaryAction={{
				content: busy ? t("common.loading") : t("common.save"),
				onAction: () => void onSave(),
				loading: busy,
			}}
		>
			<Layout>
				<Layout.Section>
					<Card>
						<BlockStack gap="500">
							<Text as="h2" variant="headingMd">
								{t("widget.personalization")}
							</Text>

							<TextField
								label={t("widget.linkText")}
								value={config.link_text}
								onChange={(value) => onChange({ ...config, link_text: value })}
								helpText={t("widget.linkTextHelp")}
								autoComplete="off"
							/>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.embedPositionLabel")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.embedPositionHelp")}
								</Text>
								<Checkbox
									label={t("widget.embedPositionBelow")}
									checked={config.embed_position !== "above_buy_buttons"}
									onChange={(checked) =>
										onChange({
											...config,
											embed_position: checked
												? "below_buy_buttons"
												: "above_buy_buttons",
										})
									}
								/>
								<Checkbox
									label={t("widget.embedPositionAbove")}
									checked={config.embed_position === "above_buy_buttons"}
									onChange={(checked) =>
										onChange({
											...config,
											embed_position: checked
												? "above_buy_buttons"
												: "below_buy_buttons",
										})
									}
								/>
							</BlockStack>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.ctaTypeLabel")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.ctaTypeHelp")}
								</Text>
								<Checkbox
									label={t("widget.ctaTypeLink")}
									checked={config.cta_type !== "button"}
									onChange={(checked) =>
										onChange({
											...config,
											cta_type: checked ? "link" : "button",
										})
									}
								/>
								<Checkbox
									label={t("widget.ctaTypeButton")}
									checked={config.cta_type === "button"}
									onChange={(checked) =>
										onChange({
											...config,
											cta_type: checked ? "button" : "link",
										})
									}
								/>
								{isButton ? (
									<RangeSlider
										output
										label={t("widget.ctaButtonRadiusLabel")}
										helpText={t("widget.ctaButtonRadiusHelp")}
										min={0}
										max={40}
										step={1}
										value={previewRadius}
										onChange={(value) =>
											onChange({
												...config,
												cta_button_border_radius: Number(value),
											})
										}
										suffix={`${previewRadius}px`}
									/>
								) : null}
							</BlockStack>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.fontModeLabel")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.fontModeHelp")}
								</Text>
								<RadioButton
									label={t("widget.fontModeStore")}
									checked={config.font_mode !== "omafit"}
									id="font-mode-store"
									name="font_mode"
									onChange={() => onChange({ ...config, font_mode: "store" })}
								/>
								<RadioButton
									label={t("widget.fontModeOmafit")}
									checked={config.font_mode === "omafit"}
									id="font-mode-omafit"
									name="font_mode"
									onChange={() => onChange({ ...config, font_mode: "omafit" })}
								/>
							</BlockStack>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.tryonLayoutLabel")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.tryonLayoutHelp")}
								</Text>
								<RadioButton
									label={t("widget.tryonLayoutDefault")}
									checked={
										config.tryon_layout !== "sidebar" &&
										config.tryon_layout !== "hero"
									}
									id="tryon-layout-default"
									name="tryon_layout"
									onChange={() =>
										onChange({ ...config, tryon_layout: "default" })
									}
								/>
								<RadioButton
									label={t("widget.tryonLayoutSidebar")}
									checked={config.tryon_layout === "sidebar"}
									id="tryon-layout-sidebar"
									name="tryon_layout"
									onChange={() =>
										onChange({ ...config, tryon_layout: "sidebar" })
									}
								/>
								<InlineStack gap="200" blockAlign="center" wrap>
									<RadioButton
										label={t("widget.tryonLayoutHero")}
										checked={config.tryon_layout === "hero"}
										disabled={!hasHeroLayoutAccess}
										id="tryon-layout-hero"
										name="tryon_layout"
										onChange={() => {
											if (hasHeroLayoutAccess)
												onChange({ ...config, tryon_layout: "hero" });
										}}
									/>
									<Badge tone={hasHeroLayoutAccess ? "success" : "attention"}>
										{t("widget.tryonLayoutHeroPlanBadge")}
									</Badge>
								</InlineStack>
								{!hasHeroLayoutAccess ? (
									<Text as="p" variant="bodySm" tone="subdued">
										{t("widget.tryonLayoutHeroLocked")}
									</Text>
								) : null}

								{config.tryon_layout === "hero" && hasHeroLayoutAccess ? (
									<BlockStack gap="200">
										<Text as="p" variant="bodySm" tone="subdued">
											{t("widget.tryonLayoutHeroImageHelp")}
										</Text>
										{config.tryon_layout_background_image ? (
											<InlineStack gap="300" blockAlign="start" wrap>
												<img
													src={config.tryon_layout_background_image}
													alt={t("widget.tryonLayoutHeroImage")}
													style={{
														width: 120,
														height: 80,
														objectFit: "cover",
														borderRadius: 8,
														border: "1px solid #E1E3E5",
													}}
												/>
												<InlineStack gap="200" wrap>
													<Button
														onClick={() => heroFileRef.current?.click()}
														loading={heroUploading}
													>
														{t("widget.changeHeroBackground")}
													</Button>
													<Button
														tone="critical"
														onClick={() =>
															onChange({
																...config,
																tryon_layout_background_image: "",
															})
														}
													>
														{t("widget.removeHeroBackground")}
													</Button>
												</InlineStack>
											</InlineStack>
										) : (
											<div>
												<Button
													onClick={() => heroFileRef.current?.click()}
													loading={heroUploading}
												>
													{heroUploading
														? t("common.loading")
														: t("widget.uploadHeroBackground")}
												</Button>
											</div>
										)}
										<input
											ref={heroFileRef}
											type="file"
											accept="image/*"
											style={{ display: "none" }}
											onChange={(event) => {
												const file = event.target.files?.[0];
												if (file) void onUploadHeroBackground(file);
												event.currentTarget.value = "";
											}}
										/>
									</BlockStack>
								) : null}
							</BlockStack>

							<Box
								background="bg-surface-secondary"
								padding="300"
								borderRadius="200"
							>
								<BlockStack gap="150">
									<InlineStack gap="200" blockAlign="center" wrap>
										<Text as="span" variant="bodyMd" fontWeight="semibold">
											{t("widget.stylistConsultantLabel")}
										</Text>
										<Badge
											tone={
												hasStylistConsultantAccess ? "success" : "attention"
											}
										>
											{t("widget.stylistConsultantPlanBadge")}
										</Badge>
									</InlineStack>
									<Text as="p" variant="bodySm" tone="subdued">
										{t("widget.stylistConsultantHelp")}
									</Text>
									<Text as="p" variant="bodySm" tone="subdued">
										{hasStylistConsultantAccess
											? t("widget.stylistConsultantEnabled")
											: t("widget.stylistConsultantLocked")}
									</Text>
								</BlockStack>
							</Box>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.logoUrl")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.logoUrlHelp")}
								</Text>
								<InlineStack gap="300" blockAlign="center" wrap>
									{config.store_logo ? (
										<img
											src={config.store_logo}
											alt={t("widget.logoUrl")}
											style={{
												height: 44,
												maxWidth: 160,
												objectFit: "contain",
												borderRadius: 6,
												border: "1px solid #E1E3E5",
												padding: 4,
												background: "#FFFFFF",
											}}
										/>
									) : null}
									<Button
										onClick={() => logoFileRef.current?.click()}
										loading={logoUploading}
									>
										{logoUploading ? t("common.loading") : t("widget.logoUrl")}
									</Button>
									{config.store_logo ? (
										<Button
											tone="critical"
											variant="plain"
											onClick={() => onChange({ ...config, store_logo: "" })}
										>
											{t("common.remove")}
										</Button>
									) : null}
								</InlineStack>
								<input
									ref={logoFileRef}
									type="file"
									accept="image/png,image/jpeg,image/webp,image/svg+xml"
									style={{ display: "none" }}
									onChange={(event) => {
										const file = event.target.files?.[0];
										if (file) void onUploadLogo(file);
										event.currentTarget.value = "";
									}}
								/>
							</BlockStack>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.primaryColor")}
								</Text>
								<InlineStack gap="300" blockAlign="center">
									<input
										type="color"
										value={previewColor}
										onChange={(event) =>
											onChange({ ...config, primary_color: event.target.value })
										}
										style={{
											width: 44,
											height: 36,
											border: "1px solid #C9CCCF",
											borderRadius: 6,
											background: "transparent",
											cursor: "pointer",
										}}
									/>
									<div style={{ flex: 1, maxWidth: 200 }}>
										<TextField
											label={t("widget.primaryColor")}
											labelHidden
											value={config.primary_color}
											onChange={(value) =>
												onChange({ ...config, primary_color: value })
											}
											autoComplete="off"
										/>
									</div>
								</InlineStack>
							</BlockStack>

							<Divider />

							<Checkbox
								label={t("widget.enable")}
								checked={config.widget_enabled}
								onChange={(checked) =>
									onChange({ ...config, widget_enabled: checked })
								}
							/>

							<Divider />

							<BlockStack gap="200">
								<Text as="span" variant="bodyMd" fontWeight="semibold">
									{t("widget.categories")}
								</Text>
								<Text as="p" variant="bodySm" tone="subdued">
									{t("widget.categoriesHint")}
								</Text>
								<InlineStack gap="200" wrap>
									{collections.map((collection) => {
										const id = String(collection.id);
										const handle = String(collection.handle || "").trim();
										const title = String(collection.title || "").trim();
										const savedTokens = [id, handle, title].filter(Boolean);
										const normalizedSaved = new Set(
											savedTokens.map((token) => normalizeCategoryToken(token)),
										);
										const active = config.excluded_collections.some((item) =>
											normalizedSaved.has(normalizeCategoryToken(item)),
										);
										return (
											<Button
												key={id}
												size="slim"
												variant={active ? "primary" : "secondary"}
												tone={active ? "critical" : undefined}
												onClick={() => {
													const nextTokens = active
														? config.excluded_collections.filter(
																(item) =>
																	!normalizedSaved.has(
																		normalizeCategoryToken(item),
																	),
															)
														: [
																...config.excluded_collections,
																...savedTokens,
															].filter(
																(item, index, list) =>
																	Boolean(item) && list.indexOf(item) === index,
															);
													onChange({
														...config,
														excluded_collections: nextTokens,
													});
												}}
											>
												{collection.title}
											</Button>
										);
									})}
								</InlineStack>
							</BlockStack>

							<InlineStack align="end">
								<Button
									variant="primary"
									onClick={() => void onSave()}
									loading={busy}
								>
									{busy ? t("common.loading") : t("common.save")}
								</Button>
							</InlineStack>
						</BlockStack>
					</Card>
				</Layout.Section>

				<Layout.Section variant="oneThird">
					<Card>
						<BlockStack gap="300">
							<Text as="h2" variant="headingMd">
								{t("widget.preview")}
							</Text>
							<Text as="p" variant="bodySm" tone="subdued">
								{t("widget.ctaPreviewLabel")}
							</Text>
							<div
								style={{
									border: "1px solid #E1E3E5",
									borderRadius: 8,
									padding: 12,
									display: "inline-block",
									width: "fit-content",
									maxWidth: "100%",
								}}
							>
								{isButton ? (
									<button
										type="button"
										style={{
											fontFamily: previewFontFamily,
											display: "inline-flex",
											alignItems: "center",
											justifyContent: "center",
											gap: 10,
											padding: "12px 22px",
											borderRadius: `${previewRadius}px`,
											border: `2px solid ${previewColor}`,
											background: "#ffffff",
											color: previewColor,
											cursor: "default",
											fontSize: 15,
											fontWeight: 600,
											lineHeight: 1.25,
											boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
											maxWidth: "100%",
										}}
									>
										<span style={{ textAlign: "center" }}>{previewText}</span>
									</button>
								) : (
									<a
										href="#"
										onClick={(event) => event.preventDefault()}
										style={{
											fontFamily: previewFontFamily,
											color: previewColor,
											textDecoration: "underline",
											textDecorationColor: previewColor,
											textUnderlineOffset: 3,
											display: "inline-block",
											cursor: "default",
										}}
									>
										{previewText}
									</a>
								)}
							</div>
						</BlockStack>
					</Card>
				</Layout.Section>
			</Layout>
		</Page>
	);
}
