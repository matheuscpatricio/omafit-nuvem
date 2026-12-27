import { describe, expect, it, vi } from "vitest";
import {
	type NubeSdkDetectionDocument,
	type NubeSdkDetectionNode,
	type NubeSdkDetectionWindow,
	hasNubeSdkMountedPdpCta,
	hasNubeSdkPdpCtaSlot,
	hasNubeSdkRuntimeSignal,
	isNubeSdkActiveOnPage,
	watchNubeSdkCoexistence,
} from "./nubeSdkDetection";

type MockDomState = {
	ids?: Record<string, NubeSdkDetectionNode | null>;
	selectors?: Record<string, NubeSdkDetectionNode | NubeSdkDetectionNode[] | null>;
};

function createMockDoc(state: MockDomState): NubeSdkDetectionDocument {
	return {
		documentElement: {} as Node,
		body: {} as Node,
		getElementById(id: string) {
			return state.ids?.[id] ?? null;
		},
		querySelector(selector: string) {
			const match = state.selectors?.[selector];
			if (Array.isArray(match)) return match[0] ?? null;
			return match ?? null;
		},
		querySelectorAll(selector: string) {
			const match = state.selectors?.[selector];
			if (!match) return [];
			return Array.isArray(match) ? match : [match];
		},
	};
}

describe("nubeSdkDetection", () => {
	it("returns false on stores without NubeSDK runtime even when theme has empty slots (Arrascaneta/Morelia)", () => {
		const doc = createMockDoc({
			ids: {
				"nubesdk-root": { childElementCount: 0, textContent: "" },
				"nubesdk-runtime": { childElementCount: 0, textContent: "" },
			},
			selectors: {
				'[data-nubesdk-slot="before_product_detail_add_to_cart"]': {
					childElementCount: 0,
					textContent: "",
				},
				'[data-nubesdk-slot="after_product_detail_add_to_cart"]': {
					childElementCount: 0,
					textContent: "",
				},
			},
		});
		const win: NubeSdkDetectionWindow = {};

		expect(hasNubeSdkPdpCtaSlot(doc)).toBe(true);
		expect(hasNubeSdkRuntimeSignal(doc, win)).toBe(false);
		expect(hasNubeSdkMountedPdpCta(doc)).toBe(false);
		expect(isNubeSdkActiveOnPage(doc, win)).toBe(false);
	});

	it("returns false on FTP-open custom themes without PDP CTA slots even if runtime script exists", () => {
		const doc = createMockDoc({
			ids: {
				"nube-sdk-script": { childElementCount: 0 },
				"nubesdk-runtime": { childElementCount: 1 },
			},
			selectors: {
				'script[src*="vanilla-adapter"]': { childElementCount: 0 },
			},
		});
		const win: NubeSdkDetectionWindow = { NubeSDKPreact: {} };

		expect(hasNubeSdkPdpCtaSlot(doc)).toBe(false);
		expect(hasNubeSdkRuntimeSignal(doc, win)).toBe(true);
		expect(isNubeSdkActiveOnPage(doc, win)).toBe(false);
	});

	it("returns true on stores with active NubeSDK runtime and PDP slots (lojadalu110)", () => {
		const doc = createMockDoc({
			ids: {
				"nube-sdk-script": { childElementCount: 0 },
				"nubesdk-runtime": { childElementCount: 0 },
			},
			selectors: {
				'script[src*="vanilla-adapter"]': { childElementCount: 0 },
				'[data-nubesdk-slot="after_product_detail_add_to_cart"]': {
					childElementCount: 0,
				},
			},
		});
		const win: NubeSdkDetectionWindow = {};

		expect(isNubeSdkActiveOnPage(doc, win)).toBe(true);
	});

	it("returns true when #nubesdk-runtime is populated alongside PDP slots", () => {
		const doc = createMockDoc({
			ids: {
				"nubesdk-runtime": { childElementCount: 1 },
			},
			selectors: {
				'[data-nubesdk-slot="before_product_detail_add_to_cart"]': {
					childElementCount: 0,
				},
			},
		});

		expect(isNubeSdkActiveOnPage(doc, {})).toBe(true);
	});

	it("returns true immediately when a PDP CTA slot already has mounted content", () => {
		const doc = createMockDoc({
			selectors: {
				'[data-nubesdk-slot="after_product_detail_add_to_cart"]': {
					childElementCount: 1,
					textContent: "Ver meu tamanho ideal",
				},
			},
		});

		expect(hasNubeSdkMountedPdpCta(doc)).toBe(true);
		expect(isNubeSdkActiveOnPage(doc, {})).toBe(true);
	});

	it("returns true when window.__omafitSdkActive is set", () => {
		const doc = createMockDoc({});
		expect(isNubeSdkActiveOnPage(doc, { __omafitSdkActive: true })).toBe(true);
	});

	it("unmounts legacy CTA immediately via MutationObserver when NubeSDK populates slot asynchronously", () => {
		const slot: NubeSdkDetectionNode = { childElementCount: 0, textContent: "" };
		const doc = createMockDoc({
			ids: {
				"nubesdk-runtime": { childElementCount: 0 },
			},
			selectors: {
				'[data-nubesdk-slot="after_product_detail_add_to_cart"]': slot,
			},
		});
		const win: NubeSdkDetectionWindow = {};

		let triggerMutation: (() => void) | null = null;
		const disconnect = vi.fn();
		const observe = vi.fn();

		class FakeMutationObserver {
			constructor(cb: () => void) {
				triggerMutation = cb;
			}
			observe = observe;
			disconnect = disconnect;
		}

		const onSdkDetected = vi.fn();
		watchNubeSdkCoexistence(onSdkDetected, {
			doc,
			win,
			ObserverCtor: FakeMutationObserver,
		});

		expect(onSdkDetected).not.toHaveBeenCalled();
		expect(observe).toHaveBeenCalledTimes(1);

		// Unrelated DOM mutation before NubeSDK mounts: legacy stays mounted.
		triggerMutation?.();
		expect(onSdkDetected).not.toHaveBeenCalled();
		expect(disconnect).not.toHaveBeenCalled();

		// NubeSDK mounts CTA asynchronously into the slot: legacy is unmounted immediately.
		slot.childElementCount = 1;
		slot.textContent = "Ver meu tamanho ideal";
		triggerMutation?.();

		expect(onSdkDetected).toHaveBeenCalledTimes(1);
		expect(disconnect).toHaveBeenCalledTimes(1);

		// Subsequent mutations do not re-trigger.
		triggerMutation?.();
		expect(onSdkDetected).toHaveBeenCalledTimes(1);
	});
});
