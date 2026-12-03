/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The affordance keeps module-level singleton state (one host, one rAF tracker, timers), so each
// test imports a fresh copy. The shadow root is closed on purpose; `__shadowRootForTest` is the
// only way in, and it is what lets these tests see the mark/chip/HUD at all.
const h = vi.hoisted(() => ({
	teardown: null as (() => void) | null,
	hintShown: 0,
}));

vi.mock("./content-api", () => ({
	api: { runtime: { getURL: () => "chrome-extension://test/autofill-ui.html" } },
}));
vi.mock("./detection", () => ({ anchorIsLive: () => true }));
vi.mock("./i18n", () => ({
	t: (key: string) => key,
}));
vi.mock("./lifecycle", () => ({
	onTeardown: (cb: () => void) => {
		h.teardown = cb;
	},
}));

type Module = typeof import("./affordance");
let mod: Module;

const FIELD_BOX = {
	left: 10,
	top: 20,
	width: 200,
	height: 40,
	right: 210,
	bottom: 60,
	x: 10,
	y: 20,
	toJSON: () => ({}),
} as DOMRect;

function input(): HTMLInputElement {
	const el = document.createElement("input");
	el.type = "text";
	document.body.appendChild(el);
	return el;
}

function root(): ShadowRoot {
	const r = mod.__shadowRootForTest();
	if (!r) throw new Error("affordance host was not created");
	return r;
}

function part<T extends Element>(selector: string): T {
	const el = root().querySelector<T>(selector);
	if (!el) throw new Error(`missing ${selector}`);
	return el;
}

beforeEach(async () => {
	vi.resetModules();
	vi.useFakeTimers();
	document.body.innerHTML = "";
	h.teardown = null;
	h.hintShown = 0;
	// jsdom has no layout. The field answers with a real box; other elements measure 20px.
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
		if (this.tagName === "INPUT") return FIELD_BOX;
		// host-offset.ts's 0x0 probe sits on the containing block's origin, so it answers 0,0.
		const el = this as HTMLElement;
		if (el.style?.position === "absolute" && el.style.width === "0px") {
			return {
				x: 0,
				y: 0,
				top: 0,
				left: 0,
				right: 0,
				bottom: 0,
				width: 0,
				height: 0,
				toJSON: () => ({}),
			} as DOMRect;
		}
		return { ...FIELD_BOX, width: 20, right: 30, toJSON: () => ({}) } as DOMRect;
	});
	vi.stubGlobal("requestAnimationFrame", () => 1);
	vi.stubGlobal("cancelAnimationFrame", () => {});
	mod = await import("./affordance");
	mod.affordance.onHintShown(() => {
		h.hintShown += 1;
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("affordance: the in-field mark", () => {
	it("pins a closed shadow host to the field's box", () => {
		const field = input();
		mod.affordance.show(field);

		const shadow = root();
		const host = shadow.host as HTMLElement;
		// Closed: the page gets null, which is what keeps the entry name unreadable.
		expect(host.shadowRoot).toBeNull();
		expect(host.style.display).toBe("block");
		expect(host.style.transform).toBe("translate3d(10px, 20px, 0)");
		expect(host.style.width).toBe("200px");
		expect(host.style.height).toBe("40px");
		expect(part(".mark")).toBeTruthy();
		expect(mod.affordance.visibleFor()).toBe(field);
		expect(mod.affordance.ownsNode(host)).toBe(true);
		expect(mod.affordance.ownsNode(document.body)).toBe(false);
	});

	it("draws the number of entries on the badge, capped at 9+", () => {
		const field = input();
		mod.affordance.show(field, { count: 3 });
		expect(part(".count").getAttribute("data-tp-text")).toBe("3");

		mod.affordance.show(field, { count: 12 });
		expect(part(".count").getAttribute("data-tp-text")).toBe("9+");

		// A suggestion/alias or a locked vault has no entry count, so the icon has no badge.
		mod.affordance.show(field, { count: 0 });
		expect(part(".count").hasAttribute("data-tp-text")).toBe(false);
		// The count rides the button's name, which says what a click does: open the menu.
		mod.affordance.show(field, { count: 3 });
		expect(part(".mark").getAttribute("aria-label")).toBe("autofillShowMenu (3)");
		mod.affordance.show(field, { count: 0 });
		expect(part(".mark").getAttribute("aria-label")).toBe("autofillShowMenu");
	});

	it("sizes the icon to the field and sits it as far from the edge as from the top", () => {
		const field = input();
		mod.affordance.show(field);
		const host = root().host as HTMLElement;
		// A 40px field: a 23px icon in a 29px button, 6px from the inline end.
		expect(host.style.getPropertyValue("--glyph-size")).toBe("23px");
		expect(host.style.getPropertyValue("--mark-size")).toBe("29px");
		expect(host.style.getPropertyValue("--mark-inset")).toBe("6px");
	});

	it("names only generic font families, so a page's own faces never draw it", () => {
		mod.affordance.show(input());
		const css = root().querySelector("style")!.textContent ?? "";
		const families = [...css.matchAll(/font-family:\s*([^;]+);/g)].flatMap((m) =>
			(m[1] ?? "").split(",").map((f) => f.trim()),
		);
		expect(families.length).toBeGreaterThan(0);
		expect(families.filter((f) => !["system-ui", "sans-serif", "inherit"].includes(f))).toEqual([]);
		expect(css.replace(/\s+/g, " ")).toContain("button { font-family: inherit; }");
	});

	it("keeps the field's text in no text node of its own", () => {
		const field = input();
		mod.affordance.show(field, { count: 3 });
		mod.affordance.flash(field, "Work account");
		mod.affordance.announce("Work account");
		vi.runAllTicks();
		const drawn = root().querySelector(".wrap")!.textContent;
		expect(drawn).not.toContain("Work account");
		expect(drawn).not.toContain("3");
	});

	it("reports the mark's rect for the collapse animation, and null when it is not drawn", () => {
		const field = input();
		mod.affordance.show(field);
		expect(mod.affordance.markRect()).not.toBeNull();

		mod.affordance.setMarkAllowed(false);
		expect(mod.affordance.markRect()).toBeNull();
	});

	it("shows the one-time hint and reports it once", () => {
		const field = input();
		mod.affordance.show(field, { hint: "Saved logins for this site" });

		expect(part(".hint").classList.contains("show")).toBe(true);
		expect(part(".hint-text").textContent).toBe("Saved logins for this site");
		expect(h.hintShown).toBe(1);

		vi.advanceTimersByTime(5000);
		expect(part(".hint").classList.contains("show")).toBe(false);
	});

	it("hides the mark in shortcut-only mode", () => {
		const field = input();
		mod.affordance.show(field);
		mod.affordance.setMarkAllowed(false);

		const host = root().host as HTMLElement;
		expect(host.style.display).toBe("none");
		expect(mod.affordance.visibleFor()).toBeNull();
	});

	it("removes its host on teardown", () => {
		const field = input();
		mod.affordance.show(field);
		const host = root().host as HTMLElement;
		h.teardown?.();
		expect(host.isConnected).toBe(false);
	});
});

describe("affordance: the pick chip", () => {
	it("shows the entry name", () => {
		const field = input();
		mod.affordance.flash(field, "Work account");
		expect(part(".pick-name").getAttribute("data-tp-text")).toBe("Work account");
	});

	it("still shows the chip in shortcut-only mode, then tears the invisible host down", () => {
		const field = input();
		mod.affordance.setMarkAllowed(false);
		mod.affordance.flash(field, "Work account");

		const host = root().host as HTMLElement;
		expect(part(".pick").classList.contains("show")).toBe(true);
		expect(host.classList.contains("no-mark")).toBe(true);

		vi.advanceTimersByTime(5000);
		expect(host.style.display).toBe("none");
	});
});

describe("RTL", () => {
	it("mirrors the chip slide and the mark zone", () => {
		const el = input();
		el.style.direction = "rtl";
		mod.affordance.show(el, { count: 1 });
		const host = document.querySelector<HTMLElement>('div[id^="bmk-"]')!;
		expect(host.style.getPropertyValue("--pick-shift")).toBe("-100%");
		// The mark sits at the inline end: the left edge in RTL.
		expect(mod.affordance.isMarkZone(el, FIELD_BOX.left + 6 + 14, FIELD_BOX.top + 20)).toBe(true);
		expect(mod.affordance.isMarkZone(el, FIELD_BOX.right - 6 - 14, FIELD_BOX.top + 20)).toBe(false);
	});
});
