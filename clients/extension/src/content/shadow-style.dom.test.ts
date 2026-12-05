/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { styleShadow } from "./shadow-style";

const shadow = () => document.createElement("div").attachShadow({ mode: "closed" });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("styleShadow", () => {
	it("adopts a constructed sheet, which a page's CSP style-src does not govern", () => {
		const root = shadow();
		root.innerHTML = "<p>x</p>";
		styleShadow(root, "p { color: red; }");
		expect(root.querySelectorAll("style")).toHaveLength(0);
		expect(root.adoptedStyleSheets).toHaveLength(1);
		expect(root.adoptedStyleSheets[0]!.cssRules[0]!.cssText).toContain("color: red");
	});

	it("shares one sheet among roots with the same styles", () => {
		const [a, b] = [shadow(), shadow()];
		styleShadow(a, "p { color: blue; }");
		styleShadow(b, "p { color: blue; }");
		expect(a.adoptedStyleSheets[0]).toBe(b.adoptedStyleSheets[0]);
	});

	it("falls back to one <style> element where sheets can't be constructed", () => {
		vi.stubGlobal(
			"CSSStyleSheet",
			class {
				constructor() {
					throw new TypeError("Illegal constructor");
				}
			},
		);
		const root = shadow();
		root.innerHTML = "<p>x</p>";
		styleShadow(root, "p { color: green; }");
		styleShadow(root, "p { color: green; }");
		expect([...root.querySelectorAll("style")].map((s) => s.textContent)).toEqual([
			"p { color: green; }",
		]);
		expect(root.firstElementChild?.tagName).toBe("STYLE");
	});
});
