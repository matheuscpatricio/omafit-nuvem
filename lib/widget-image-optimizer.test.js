import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
	InvalidWidgetImageError,
	optimizeWidgetUploadImage,
	WIDGET_UPLOAD_CACHE_CONTROL,
} from "./widget-image-optimizer.js";

describe("optimizeWidgetUploadImage", () => {
	it("converts oversized transparent PNG logos to WebP inside 480x160 preserving alpha", async () => {
		const rawPng = await sharp({
			create: {
				width: 1200,
				height: 600,
				channels: 4,
				background: { r: 220, g: 38, b: 38, alpha: 0.5 },
			},
		})
			.png()
			.toBuffer();

		const result = await optimizeWidgetUploadImage(rawPng, {
			kind: "logo",
			contentType: "image/png",
		});

		expect(result.contentType).toBe("image/webp");
		expect(result.extension).toBe("webp");
		const meta = await sharp(result.buffer).metadata();
		expect(meta.format).toBe("webp");
		expect(meta.hasAlpha).toBe(true);
		expect(meta.width).toBe(320);
		expect(meta.height).toBe(160);
	});

	it("does not enlarge small logos", async () => {
		const smallPng = await sharp({
			create: {
				width: 120,
				height: 40,
				channels: 4,
				background: { r: 15, g: 23, b: 42, alpha: 1 },
			},
		})
			.png()
			.toBuffer();

		const result = await optimizeWidgetUploadImage(smallPng, {
			kind: "logo",
			contentType: "image/png",
		});
		const meta = await sharp(result.buffer).metadata();
		expect(meta.format).toBe("webp");
		expect(meta.width).toBe(120);
		expect(meta.height).toBe(40);
	});

	it("preserves SVG logos intact", async () => {
		const svg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 30"><rect width="100" height="30"/></svg>',
		);
		const result = await optimizeWidgetUploadImage(svg, {
			kind: "logo",
			contentType: "image/svg+xml",
		});

		expect(result.contentType).toBe("image/svg+xml");
		expect(result.extension).toBe("svg");
		expect(result.buffer.equals(svg)).toBe(true);
	});

	it("converts oversized hero JPEGs to WebP inside 1600x1200 without enlarging smaller ones", async () => {
		const rawJpg = await sharp({
			create: {
				width: 2400,
				height: 1800,
				channels: 3,
				background: { r: 30, g: 41, b: 59 },
			},
		})
			.jpeg({ quality: 95 })
			.toBuffer();

		const large = await optimizeWidgetUploadImage(rawJpg, {
			kind: "hero",
			contentType: "image/jpeg",
		});
		expect(large.contentType).toBe("image/webp");
		expect(large.extension).toBe("webp");
		const largeMeta = await sharp(large.buffer).metadata();
		expect(largeMeta.format).toBe("webp");
		expect(largeMeta.width).toBe(1600);
		expect(largeMeta.height).toBe(1200);

		const smallJpg = await sharp({
			create: {
				width: 800,
				height: 600,
				channels: 3,
				background: { r: 10, g: 10, b: 10 },
			},
		})
			.jpeg()
			.toBuffer();
		const small = await optimizeWidgetUploadImage(smallJpg, {
			kind: "hero",
			contentType: "image/jpeg",
		});
		const smallMeta = await sharp(small.buffer).metadata();
		expect(smallMeta.width).toBe(800);
		expect(smallMeta.height).toBe(600);
	});

	it("rejects corrupted or empty buffers with InvalidWidgetImageError", async () => {
		await expect(
			optimizeWidgetUploadImage(Buffer.from("not-an-image"), {
				kind: "logo",
				contentType: "image/png",
			}),
		).rejects.toBeInstanceOf(InvalidWidgetImageError);

		await expect(
			optimizeWidgetUploadImage(Buffer.alloc(0), {
				kind: "hero",
				contentType: "image/jpeg",
			}),
		).rejects.toBeInstanceOf(InvalidWidgetImageError);
	});

	it("exports a 1-year cache-control header value", () => {
		expect(WIDGET_UPLOAD_CACHE_CONTROL).toBe("max-age=31536000");
	});
});
