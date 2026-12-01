import { Clipboard } from "@capacitor/clipboard";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { clipboardClearMs, PREF_CLIPBOARD_SECONDS } from "@core/hooks/usePrefs";
import type { ClipboardAdapter } from "@core/index";
import { mobileStorage } from "./storage";

// Android (SensitiveClipboardPlugin.kt): marked sensitive, so the copy preview and keyboards'
// clipboard history hide it (#295), and cleared natively after Settings' "Clipboard auto-clear".
const Sensitive = registerPlugin<{ copy(options: { text: string }): Promise<void> }>(
	"SensitiveClipboard",
);

// Elsewhere Capacitor's clipboard is plain text with no timeout, so we run our own auto-clear
// timer. NOTE: a JS timer does not survive the app being backgrounded/killed.
let clearTimer: ReturnType<typeof setTimeout> | undefined;

export const mobileClipboard: ClipboardAdapter = {
	async copy(text) {
		// Per call: getPlatform() answers "web" until the bridge is injected (see biometric.ts).
		if (Capacitor.getPlatform() === "android") return Sensitive.copy({ text });
		await Clipboard.write({ string: text });
		const after = clipboardClearMs(
			await mobileStorage.getMeta(PREF_CLIPBOARD_SECONDS).catch(() => null),
		);
		// Reset after the read, so a copy that overlapped this one can't leave its timer running.
		if (clearTimer) clearTimeout(clearTimer);
		clearTimer = setTimeout(() => {
			void Clipboard.write({ string: "" });
		}, after);
	},
	// Non-sensitive copy (donation address, URL): no auto-clear timer, so it persists.
	async copyPlain(text) {
		await Clipboard.write({ string: text });
	},
};
