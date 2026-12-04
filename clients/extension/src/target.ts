import type { Target } from "@core/flags";

/** Build target: firefox runs on a moz-extension:// origin, everything else is chromium. */
export const extensionTarget: Target =
	typeof location !== "undefined" && location.protocol === "moz-extension:"
		? "firefox"
		: "chromium";
