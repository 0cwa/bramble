// Text size: how much bigger than the default Bramble draws its text. See
// docs/display-accessibility.md. A device setting like the theme: it applies before unlock, so it
// lives in localStorage and is never synced.

/** The sizes offered besides "System". Few and coarse on purpose: the extension's in-page UI
 * follows the setting, and a page can measure it there. */
export const TEXT_SIZE_STEPS = [0.85, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3.1] as const;
const MAX_STEP: number = TEXT_SIZE_STEPS[TEXT_SIZE_STEPS.length - 1] ?? 1;

/** "system" follows the OS (or the browser's font size); a number is a step the user chose. */
export type TextSize = "system" | number;

export const TEXT_SIZE_KEY = "vault-text-size";
/** The last scale the OS reported, so the next launch paints at it before the OS answers again. */
const SYSTEM_KEY = "vault-text-size-system";

// iOS's largest accessibility size is 3.12; nothing real is smaller than about 0.8.
const MIN = 0.75;
const MAX = 3.5;

export function clampScale(scale: number): number {
	if (!Number.isFinite(scale) || scale <= 0) return 1;
	return Math.round(Math.min(MAX, Math.max(MIN, scale)) * 100) / 100;
}

export function readTextSize(): TextSize {
	const stored = Number(localStorage.getItem(TEXT_SIZE_KEY));
	return (TEXT_SIZE_STEPS as readonly number[]).includes(stored) ? stored : "system";
}

export function writeTextSize(size: TextSize): void {
	if (size === "system") localStorage.removeItem(TEXT_SIZE_KEY);
	else localStorage.setItem(TEXT_SIZE_KEY, String(size));
}

/** The browser's default font size against the 16px everyone else assumes (Chrome: Settings,
 * Appearance, Font size). The only system text size an extension can see. */
export function browserTextScale(): number {
	const probe = document.createElement("div");
	probe.style.cssText = "position:absolute;visibility:hidden;font-size:medium";
	document.documentElement.append(probe);
	const px = Number.parseFloat(getComputedStyle(probe).fontSize);
	probe.remove();
	return clampScale(px / 16);
}

export function readSystemScale(): number {
	const cached = Number(localStorage.getItem(SYSTEM_KEY));
	return cached > 0 ? clampScale(cached) : browserTextScale();
}

export function cacheSystemScale(scale: number): void {
	localStorage.setItem(SYSTEM_KEY, String(clampScale(scale)));
}

/** Above the default size, where a name cut off with an ellipsis is a name someone can't read. */
export function isTextLarge(scale: number): boolean {
	return scale > 1.05;
}

export function applyTextScale(scale: number): void {
	const root = document.documentElement;
	root.style.setProperty("--text-scale", String(clampScale(scale)));
	// The `text-large:` variant (styles/theme.css).
	root.toggleAttribute("data-text-large", isTextLarge(scale));
}

/** The setting after Ctrl/Cmd with plus (1), minus (-1) or 0 (back to System), from the size now
 * showing. */
export function stepTextSize(current: number, direction: 1 | -1 | 0): TextSize {
	if (direction === 0) return "system";
	if (direction === 1) return TEXT_SIZE_STEPS.find((s) => s > current + 0.001) ?? MAX_STEP;
	return [...TEXT_SIZE_STEPS].reverse().find((s) => s < current - 0.001) ?? TEXT_SIZE_STEPS[0];
}

/** For a window with no TextSizeProvider (the desktop's Quick Access): apply the setting now, and
 * again whenever another window of the app changes it or learns a new system size. */
export function followTextSize(): () => void {
	const apply = () => {
		const size = readTextSize();
		applyTextScale(size === "system" ? readSystemScale() : size);
	};
	apply();
	const onStorage = (e: StorageEvent) => {
		if (e.key === TEXT_SIZE_KEY || e.key === SYSTEM_KEY || e.key === null) apply();
	};
	window.addEventListener("storage", onStorage);
	return () => window.removeEventListener("storage", onStorage);
}
