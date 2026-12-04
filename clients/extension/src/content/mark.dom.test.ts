/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endPaddingInUse } from "./mark";

// jsdom has no layout: every element answers with the box set here, or none.
const boxes = new Map<Element, DOMRect>();
const box = (left: number, top: number, width: number, height: number) =>
	({
		left,
		top,
		width,
		height,
		right: left + width,
		bottom: top + height,
		x: left,
		y: top,
		toJSON: () => ({}),
	}) as DOMRect;

// A 460x56 field at 0,0 with 15px padding at its start and 43px at its end, as Apple's sign-in has.
function field(html = ""): HTMLInputElement {
	document.body.innerHTML = `<form><div class="cell"><input style="padding: 0 43px 0 15px" />${html}</div></form>`;
	const input = document.querySelector("input")!;
	boxes.set(input, box(0, 0, 460, 56));
	return input;
}

beforeEach(() => {
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
		return boxes.get(this) ?? box(0, 0, 0, 0);
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	boxes.clear();
	document.body.innerHTML = "";
});

describe("endPaddingInUse", () => {
	it("finds nothing in padding the site left empty", () => {
		const input = field('<span class="sr-only">Error</span>');
		boxes.set(document.querySelector(".sr-only")!, box(459, 55, 1, 1));
		expect(endPaddingInUse(input)).toBe(false);
	});

	it("finds an icon drawn in the end padding, though it ignores the pointer", () => {
		const input = field('<svg class="icon" style="pointer-events: none"></svg>');
		boxes.set(document.querySelector(".icon")!, box(428, 18, 20, 20));
		expect(endPaddingInUse(input)).toBe(true);
	});

	it("does not take a floating label as wide as the field for an icon", () => {
		const input = field('<span class="label">Email or Phone Number</span>');
		boxes.set(document.querySelector(".label")!, box(15, 4, 440, 18));
		expect(endPaddingInUse(input)).toBe(false);
	});

	it("skips an icon the page hides, and one beside the field rather than in it", () => {
		const input = field(
			'<svg class="hidden" style="visibility: hidden"></svg><svg class="below"></svg>',
		);
		boxes.set(document.querySelector(".hidden")!, box(428, 18, 20, 20));
		boxes.set(document.querySelector(".below")!, box(428, 70, 20, 20));
		expect(endPaddingInUse(input)).toBe(false);
	});

	it("reads the start of an RTL field as its end", () => {
		const input = field('<svg class="icon"></svg>');
		input.style.direction = "rtl";
		input.style.padding = "0 15px 0 43px";
		boxes.set(document.querySelector(".icon")!, box(12, 18, 20, 20));
		expect(endPaddingInUse(input)).toBe(true);
	});
});
