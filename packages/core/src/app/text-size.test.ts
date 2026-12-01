/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it } from "vitest";
import {
	applyTextScale,
	clampScale,
	readTextSize,
	stepTextSize,
	TEXT_SIZE_STEPS,
	writeTextSize,
} from "./text-size";

afterEach(() => localStorage.clear());

describe("the Text size setting", () => {
	it("is System until a step is chosen, and back to System when cleared", () => {
		expect(readTextSize()).toBe("system");
		writeTextSize(2);
		expect(readTextSize()).toBe(2);
		writeTextSize("system");
		expect(readTextSize()).toBe("system");
	});

	it("reads anything but a step it offers as System", () => {
		for (const stored of ["1.4", "abc", "0", "-2", "99"]) {
			localStorage.setItem("vault-text-size", stored);
			expect(readTextSize()).toBe("system");
		}
	});
});

describe("stepTextSize, for Ctrl/Cmd with plus, minus and 0", () => {
	it("moves to the next step up or down from the size showing", () => {
		expect(stepTextSize(1, 1)).toBe(1.15);
		expect(stepTextSize(1, -1)).toBe(0.85);
		// A system size between two steps goes to the nearer one in that direction.
		expect(stepTextSize(1.35, 1)).toBe(1.5);
		expect(stepTextSize(1.35, -1)).toBe(1.3);
	});

	it("stops at either end, and 0 goes back to System", () => {
		const last = TEXT_SIZE_STEPS[TEXT_SIZE_STEPS.length - 1] ?? 0;
		expect(stepTextSize(last, 1)).toBe(last);
		expect(stepTextSize(3.12, 1)).toBe(last);
		expect(stepTextSize(0.85, -1)).toBe(0.85);
		expect(stepTextSize(2, 0)).toBe("system");
	});
});

describe("applyTextScale", () => {
	it("sets the scale, and marks the page as large text only above the default", () => {
		const root = document.documentElement;
		applyTextScale(1);
		expect(root.style.getPropertyValue("--text-scale")).toBe("1");
		expect(root.hasAttribute("data-text-large")).toBe(false);
		applyTextScale(1.3);
		expect(root.style.getPropertyValue("--text-scale")).toBe("1.3");
		expect(root.hasAttribute("data-text-large")).toBe(true);
		applyTextScale(0.85);
		expect(root.hasAttribute("data-text-large")).toBe(false);
	});

	it("keeps an OS value it can't use within bounds", () => {
		expect(clampScale(Number.NaN)).toBe(1);
		expect(clampScale(0)).toBe(1);
		expect(clampScale(9)).toBe(3.5);
		expect(clampScale(0.5)).toBe(0.75);
		expect(clampScale(1.3456)).toBe(1.35);
	});
});
