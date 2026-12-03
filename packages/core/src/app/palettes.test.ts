/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it } from "vitest";
import {
	applyPalette,
	PALETTE_TOKENS,
	PALETTES,
	type Palette,
	type PaletteToken,
	paletteGroups,
	paletteSchema,
	readPalette,
	writePalette,
} from "./palettes";

afterEach(() => {
	localStorage.clear();
	document.documentElement.removeAttribute("style");
});

// WCAG 2.x relative luminance and contrast ratio, for #rgb / #rrggbb.
function luminance(hex: string): number {
	const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (c) => c + c) : hex;
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}

// [foreground, background, minimum]: 4.5 for text (WCAG 1.4.3), 3 for field edges and focus (1.4.11).
const PAIRS: [PaletteToken, PaletteToken, number][] = [
	["foreground", "background", 4.5],
	["foreground", "card", 4.5],
	["foreground", "muted", 4.5],
	["card-foreground", "card", 4.5],
	["muted-foreground", "background", 4.5],
	["muted-foreground", "card", 4.5],
	["muted-foreground", "muted", 4.5],
	["primary", "background", 4.5],
	["primary", "card", 4.5],
	["primary-foreground", "primary", 4.5],
	["accent-foreground", "accent", 4.5],
	["destructive", "background", 4.5],
	["destructive", "card", 4.5],
	["destructive-foreground", "destructive", 4.5],
	["warning", "background", 4.5],
	["warning", "card", 4.5],
	["success", "background", 4.5],
	["success", "card", 4.5],
	["input-border", "background", 3],
	["input-border", "card", 3],
	["ring", "background", 3],
	["ring", "card", 3],
];

const builtIn: [string, Palette][] = Object.entries(PALETTES).filter(([id]) => id !== "bramble");

describe.each(builtIn)("the %s palette", (_id, palette) => {
	it("is a valid palette file", () => {
		expect(paletteSchema.safeParse(palette).success).toBe(true);
	});

	for (const scheme of ["light", "dark"] as const) {
		it(`sets every token in ${scheme}, readable at WCAG AA`, () => {
			const set = palette[scheme] as Record<PaletteToken, string>;
			expect(Object.keys(set).sort()).toEqual([...PALETTE_TOKENS].sort());
			const failing = PAIRS.filter(([fg, bg, min]) => contrast(set[fg], set[bg]) < min).map(
				([fg, bg, min]) => `${fg} on ${bg}: ${contrast(set[fg], set[bg]).toFixed(2)} < ${min}`,
			);
			expect(failing).toEqual([]);
		});
	}
});

describe("the palette format", () => {
	it("takes hex colors only, for tokens it knows", () => {
		const parse = (light: Record<string, string>) =>
			paletteSchema.safeParse({ name: "Test", light }).success;
		expect(parse({ background: "#fff", foreground: "#1e1e2e" })).toBe(true);
		expect(parse({ background: "url(https://example.com/x.png)" })).toBe(false);
		expect(parse({ background: "var(--card)" })).toBe(false);
		expect(parse({ background: "#fff; color: red" })).toBe(false);
		expect(parse({ "text-scale": "#fff" })).toBe(false);
	});
});

describe("the palette setting", () => {
	it("is Bramble until one is chosen, and reads an unknown id as Bramble", () => {
		expect(readPalette()).toBe("bramble");
		writePalette("catppuccin-mocha");
		expect(readPalette()).toBe("catppuccin-mocha");
		localStorage.setItem("vault-palette", "toString");
		expect(readPalette()).toBe("bramble");
	});

	it("lists Catppuccin's flavors under one heading", () => {
		expect(paletteGroups()).toEqual([
			{ ids: ["bramble"] },
			{
				family: "Catppuccin",
				ids: ["catppuccin-frappe", "catppuccin-macchiato", "catppuccin-mocha"],
			},
		]);
	});

	it("sets the scheme's colors on <html> and clears them for Bramble", () => {
		const style = document.documentElement.style;
		const mocha = PALETTES["catppuccin-mocha"];
		applyPalette("catppuccin-mocha", true);
		expect(style.getPropertyValue("--background")).toBe(mocha.dark.background);
		applyPalette("catppuccin-mocha", false);
		expect(style.getPropertyValue("--background")).toBe(mocha.light.background);
		applyPalette("bramble", false);
		expect(style.getPropertyValue("--background")).toBe("");
	});
});
