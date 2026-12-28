import type { NubeSDK, NubeSDKState } from "@tiendanube/nube-sdk-types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./main";

function createProductState(): NubeSDKState {
	return {
		store: {
			id: 123,
			name: "Loja Teste",
			domain: "lojateste.nuvemshop.com.br",
			currency: "BRL",
			language: "pt",
		},
		location: {
			page: {
				type: "product",
				data: {
					product: {
						id: 99,
						name: { pt: "Vestido" },
						handle: { pt: "vestido" },
						categories: [1],
						variants: [{ id: 456 }],
					},
				},
			},
		},
	} as NubeSDKState;
}

function createMockNube(fetchMock: ReturnType<typeof vi.fn>) {
	const handlers = new Map<string, () => void>();
	const mockNube: Partial<NubeSDK> = {
		on: vi.fn((event: string, handler: () => void) => {
			handlers.set(event, handler);
		}),
		render: vi.fn(),
		clearSlot: vi.fn(),
		send: vi.fn(),
		getBrowserAPIs: vi.fn(() => ({
			postMessageToIframe: vi.fn(),
		})),
		getState: vi.fn(() => createProductState()),
	};

	vi.stubGlobal("fetch", fetchMock);

	App(mockNube as NubeSDK);

	return {
		mockNube,
		triggerPageLoaded: async () => {
			const handler = handlers.get("page:loaded");
			if (!handler) throw new Error("page:loaded handler not registered");
			await handler();
		},
	};
}

describe("App", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("should register storefront widget on initialization", () => {
		const { mockNube } = createMockNube(
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({
					config: {
						link_text: "Ver meu tamanho ideal",
						widget_enabled: true,
						excluded_collections: [],
						primary_color: "#810707",
					},
					widgetUrl:
						"https://omafit-nuvem-production.up.railway.app/widget.html",
					storefront_sdk_enabled: true,
				}),
			}),
		);

		expect(mockNube.on).toHaveBeenCalledWith(
			"page:loaded",
			expect.any(Function),
		);
		expect(mockNube.on).toHaveBeenCalledWith(
			"location:updated",
			expect.any(Function),
		);
		expect(mockNube.on).toHaveBeenCalledWith(
			"cart:add:success",
			expect.any(Function),
		);
		expect(mockNube.on).toHaveBeenCalledWith(
			"cart:add:fail",
			expect.any(Function),
		);
		expect(mockNube.clearSlot).toHaveBeenCalledWith(
			"before_product_detail_add_to_cart",
		);
		expect(mockNube.clearSlot).toHaveBeenCalledWith(
			"after_product_detail_add_to_cart",
		);
		expect(mockNube.clearSlot).toHaveBeenCalledWith("modal_content");
	});

	it("clears slots and skips SDK CTA when storefront_sdk_enabled is false", async () => {
		const { mockNube, triggerPageLoaded } = createMockNube(
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({
					config: {
						link_text: "Ver meu tamanho ideal",
						widget_enabled: true,
						excluded_collections: [],
					},
					widgetUrl:
						"https://omafit-nuvem-production.up.railway.app/widget.html",
					storefront_sdk_enabled: false,
				}),
			}),
		);

		const pageWindow = {
			setTimeout: () => 0,
		} as unknown as Window & { __omafitSdkActive?: boolean };
		vi.stubGlobal("window", pageWindow);

		await triggerPageLoaded();
		await vi.waitFor(() => {
			expect(pageWindow.__omafitSdkActive).toBe(false);
		});

		expect(mockNube.render).not.toHaveBeenCalled();
		expect(mockNube.clearSlot).toHaveBeenCalledWith(
			"before_product_detail_add_to_cart",
		);
		expect(mockNube.clearSlot).toHaveBeenCalledWith(
			"after_product_detail_add_to_cart",
		);
		expect(mockNube.clearSlot).toHaveBeenCalledWith("modal_content");
	});

	it("does not render the CTA when the product category is excluded", async () => {
		const { mockNube, triggerPageLoaded } = createMockNube(
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({
					config: {
						link_text: "Ver meu tamanho ideal",
						widget_enabled: true,
						excluded_collections: ["1", "acessorios", "Acessórios"],
					},
					widgetUrl:
						"https://omafit-nuvem-production.up.railway.app/widget.html",
					storefront_sdk_enabled: true,
				}),
			}),
		);

		await triggerPageLoaded();
		await vi.waitFor(() => {
			expect(mockNube.clearSlot).toHaveBeenCalled();
		});

		expect(mockNube.render).not.toHaveBeenCalled();
	});

	it("renders SDK CTA on Morelia when API enables SDK", async () => {
		vi.stubGlobal("window", {
			LS: { theme: { name: "morelia" } },
		});
		vi.stubGlobal("self", { __APP_DATA__: { id: "omafit-test" } });
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				config: {
					link_text: "Assistente inteligente",
					widget_enabled: true,
					excluded_collections: [],
					cta_type: "button",
				},
				widgetUrl: "https://omafit-nuvem-production.up.railway.app/widget.html",
				storefront_sdk_enabled: true,
			}),
		});
		const { mockNube, triggerPageLoaded } = createMockNube(fetchMock);

		await triggerPageLoaded();
		await vi.waitFor(() => {
			expect(mockNube.render).toHaveBeenCalled();
		});

		expect(fetchMock).toHaveBeenCalled();
		const configUrl = String(fetchMock.mock.calls[0]?.[0] || "");
		expect(configUrl).toContain("theme=morelia");
		expect(configUrl).toContain("/api/storefront/widget-config");
	});

	it("adds strictly 1 unit and ignores duplicate/burst add-to-cart messages", async () => {
		vi.stubGlobal("window", {
			LS: { theme: { name: "morelia" } },
		});
		vi.stubGlobal("self", { __APP_DATA__: { id: "omafit-test" } });
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				config: {
					link_text: "Ver meu tamanho ideal",
					widget_enabled: true,
					excluded_collections: [],
				},
				widgetUrl: "https://omafit-nuvem-production.up.railway.app/widget.html",
				storefront_sdk_enabled: true,
			}),
		});
		const { mockNube, triggerPageLoaded } = createMockNube(fetchMock);

		await triggerPageLoaded();
		await vi.waitFor(() => {
			expect(mockNube.render).toHaveBeenCalled();
		});

		const ctaRenderCall = (
			mockNube.render as ReturnType<typeof vi.fn>
		).mock.calls.find((call) => call[0] === "after_product_detail_add_to_cart");
		expect(ctaRenderCall).toBeDefined();
		const ctaElement = ctaRenderCall?.[1] as {
			onClick?: () => void;
			props?: { onClick?: () => void };
		};
		const onOpen = ctaElement?.props?.onClick || ctaElement?.onClick;
		expect(typeof onOpen).toBe("function");
		onOpen?.();

		const modalRenderCall = (
			mockNube.render as ReturnType<typeof vi.fn>
		).mock.calls.find((call) => call[0] === "modal_content");
		expect(modalRenderCall).toBeDefined();
		const modalElement = modalRenderCall?.[1] as {
			children?: Array<{
				type?: string;
				onMessage?: (e: unknown) => void;
				props?: { onMessage?: (e: unknown) => void };
			}>;
			props?: {
				children?: Array<{
					type?: string;
					onMessage?: (e: unknown) => void;
					props?: { onMessage?: (e: unknown) => void };
				}>;
			};
		};
		const modalChildren = modalElement?.props?.children || modalElement?.children || [];
		const iframeNode = modalChildren.find(
			(child) => child && (child.onMessage || child.props?.onMessage),
		);
		const onMessage = iframeNode?.onMessage || iframeNode?.props?.onMessage;
		expect(typeof onMessage).toBe("function");

		// First add-to-cart request
		onMessage?.({
			value: {
				type: "omafit-add-to-cart-request",
				requestId: "cart_req_1",
				quantity: 1,
				selection: { recommended_size: "M" },
			},
		});
		// Duplicate same requestId
		onMessage?.({
			value: {
				type: "omafit-add-to-cart-request",
				requestId: "cart_req_1",
				quantity: 1,
				selection: { recommended_size: "M" },
			},
		});
		// Rapid double-click with different requestId while in-flight
		onMessage?.({
			value: {
				type: "omafit-add-to-cart-request",
				requestId: "cart_req_2",
				quantity: 1,
				selection: { recommended_size: "M" },
			},
		});

		expect(mockNube.send).toHaveBeenCalledTimes(1);
		const sendCall = (mockNube.send as ReturnType<typeof vi.fn>).mock.calls[0];
		expect(sendCall?.[0]).toBe("cart:add");
		const cartUpdate = (
			sendCall?.[1] as () => {
				cart: {
					items: Array<{
						quantity: number;
						variant_id: number;
						product_id: number;
					}>;
				};
			}
		)();
		expect(cartUpdate.cart.items).toHaveLength(1);
		expect(cartUpdate.cart.items[0]?.quantity).toBe(1);
		expect(cartUpdate.cart.items[0]?.product_id).toBe(99);
		expect(cartUpdate.cart.items[0]?.variant_id).toBe(456);
	});
});
