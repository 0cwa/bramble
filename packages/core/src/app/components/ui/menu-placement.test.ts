import { describe, expect, it } from "vitest";
import { placeMenu } from "./menu-placement";

// #323: a row near the bottom of the list opened its menu downward, past the list's edge, so the
// last items (Copy verification code) could not be reached.
describe("placeMenu", () => {
	const clip = { top: 100, bottom: 600 };

	it("opens below when it fits there", () => {
		expect(placeMenu({ top: 120, bottom: 150 }, clip, 160)).toBe(false);
	});

	it("opens above a button near the bottom edge", () => {
		expect(placeMenu({ top: 540, bottom: 570 }, clip, 160)).toBe(true);
	});

	// Past the bottom of a scrolling list it can still be scrolled to; past the top it can't.
	it("stays below when it fits neither way", () => {
		expect(placeMenu({ top: 300, bottom: 330 }, { top: 100, bottom: 400 }, 400)).toBe(false);
	});
});
