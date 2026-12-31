
import { describe, expect, it } from "vitest";
import {
	captureEmailEnabledFromConfig,
	emailCaptureCopy,
	emailCaptureStorageKeys,
} from "./storefrontEmailCapture";

describe("storefront email capture copy and toggle", () => {
	it("uses the Shopify Portuguese copy and explicit consent text", () => {
		const copy = emailCaptureCopy("pt-BR");
		expect(copy.title("Camisa")).toBe("Gostou de Camisa?");
		expect(copy.hint).toContain("A foto do provador não é guardada.");
		expect(copy.consent).toBe("Ao salvar, você aceita receber e-mails da loja sobre esta peça.");
		expect(copy.button).toBe("Salvar e-mail");
		expect(copy.dismiss).toBe("Agora não");
		expect(copy.success).toBe("E-mail salvo.");
	});

	it("localizes Spanish and English", () => {
		expect(emailCaptureCopy("es").button).toBe("Guardar correo");
		expect(emailCaptureCopy("en").button).toBe("Save email");
	});

	it("hides capture when the store toggle is off", () => {
		expect(captureEmailEnabledFromConfig({ capture_email_enabled: false })).toBe(false);
		expect(captureEmailEnabledFromConfig({ captureEmailEnabled: false })).toBe(false);
		expect(captureEmailEnabledFromConfig({})).toBe(true);
	});

	it("scopes saved and dismissed state per shop and product", () => {
		expect(emailCaptureStorageKeys("nuvemshop/1", "camisa")).toEqual({
			savedKey: "omafit_email_saved_v1:nuvemshop/1:camisa",
			dismissKey: "omafit_email_dismiss_v1:nuvemshop/1:camisa",
		});
	});
});
