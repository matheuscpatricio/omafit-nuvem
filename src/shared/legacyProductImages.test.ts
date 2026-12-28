import { describe, expect, it } from "vitest";
import {
	type LegacyImageDocumentLike,
	type LegacyImageElementLike,
	type LegacyMetaElementLike,
	collectLegacyProductImages,
} from "./legacyProductImages";

function makeImg(attrs: Record<string, string>, currentSrc?: string): LegacyImageElementLike {
	return {
		getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
		currentSrc,
	};
}

function makeDoc(options: {
	ogSecure?: string;
	ogImage?: string;
	galleryImages?: LegacyImageElementLike[];
}): LegacyImageDocumentLike {
	return {
		querySelector(selector: string): LegacyMetaElementLike | null {
			if (selector === 'meta[property="og:image:secure_url"]' && options.ogSecure) {
				return { content: options.ogSecure };
			}
			if (selector === 'meta[property="og:image"]' && options.ogImage) {
				return { content: options.ogImage };
			}
			return null;
		},
		querySelectorAll(): ArrayLike<LegacyImageElementLike> {
			return options.galleryImages ?? [];
		},
	};
}

describe("collectLegacyProductImages", () => {
	const pageHref = "https://arrascaneta.lojavirtualnuvem.com.br/produtos/sueter-preto-de-la/";

	it("collects og:image and gallery images while normalizing protocol-relative URLs", () => {
		const doc = makeDoc({
			ogSecure:
				"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-640.webp",
			ogImage:
				"http://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-640.webp",
			galleryImages: [
				makeImg({
					src: "//dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-480.webp",
					"data-zoom":
						"//dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-1024.webp",
				}),
				makeImg({
					"data-src":
						"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-costas.webp",
				}),
			],
		});

		expect(collectLegacyProductImages(doc, pageHref)).toEqual([
			"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-640.webp",
			"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-1024.webp",
			"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-costas.webp",
		]);
	});

	it("ignores empty src attributes even if browser currentSrc resolves to window.location.href", () => {
		const doc = makeDoc({
			ogSecure:
				"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-640.webp",
			galleryImages: [
				makeImg({ src: "" }, pageHref),
				makeImg({ src: pageHref }, pageHref),
			],
		});

		expect(collectLegacyProductImages(doc, pageHref)).toEqual([
			"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-640.webp",
		]);
	});

	it("filters out external social/share icons such as Pinterest PinExt.png and SVGs", () => {
		const doc = makeDoc({
			galleryImages: [
				makeImg({ src: "//assets.pinterest.com/images/PinExt.png" }),
				makeImg({ src: "https://cdn.example.com/icons/badge.svg" }),
				makeImg({
					src: "https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-real.webp",
				}),
			],
		});

		expect(collectLegacyProductImages(doc, pageHref)).toEqual([
			"https://dcdn-us.mitiendanube.com/stores/006/994/912/products/sueter-real.webp",
		]);
	});
});
