import React from "react";
import { createRoot } from "react-dom/client";
import { FootwearWidgetPage } from "./widget-app/FootwearWidgetPage";

const mountNode = document.getElementById("app");

if (mountNode) {
	createRoot(mountNode).render(
		<React.StrictMode>
			<FootwearWidgetPage />
		</React.StrictMode>,
	);
}

if (typeof window !== "undefined" && window.parent !== window) {
	window.requestAnimationFrame(() => {
		window.requestAnimationFrame(() => {
			try {
				window.parent.postMessage({ type: "omafit-embed-ready" }, "*");
			} catch {
				// ignore cross-origin failure
			}
		});
	});
}
