import { LINK_SCHEMES } from "@core/util/url";
import { invoke } from "@tauri-apps/api/core";

/** Opens a web link meant for a new tab (or Ctrl/Shift-clicked) in the user's browser, as
 * tauri-plugin-opener's click handler did, but through the shell's `open_link` (#341). A Link
 * field's other schemes (mailto:, ssh:, ...) always open in their app: the webview can't follow
 * them (docs/custom-fields.md). */
export function openLinksInBrowser(target: Window = window) {
	target.addEventListener("click", (event) => {
		if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey) return;
		const link = event
			.composedPath()
			.find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
		if (!link?.href) return;
		const url = new URL(link.href);
		const scheme = url.protocol.slice(0, -1);
		if (!LINK_SCHEMES.includes(scheme)) return;
		const web = scheme === "https" || scheme === "http";
		if (web && link.target !== "_blank" && !event.ctrlKey && !event.shiftKey) return;
		event.preventDefault();
		void invoke("open_link", { url: url.href }).catch((e) =>
			console.error("[links] not opened:", e),
		);
	});
}
