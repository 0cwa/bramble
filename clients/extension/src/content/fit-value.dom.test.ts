/**
 * @vitest-environment jsdom
 */
// The first form of a value a field accepts: its type, its maxlength (never cut short) and its
// pattern. docs/identities.md, "Fitting a value to a field".

import { afterEach, describe, expect, it } from "vitest";
import { fitValue } from "./fit-value";

afterEach(() => {
	document.body.innerHTML = "";
});

function input(attrs: Record<string, string> = {}): HTMLInputElement {
	const el = document.createElement("input");
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	document.body.append(el);
	return el;
}

describe("fitValue", () => {
	it("never cuts a value short", () => {
		expect(fitValue(input({ maxlength: "5" }), ["M5V 2T6", "M5V2T6"])).toBeNull();
		expect(fitValue(input({ maxlength: "6" }), ["M5V 2T6", "M5V2T6"])).toBe("M5V2T6");
		expect(fitValue(input({ maxlength: "7" }), ["M5V 2T6", "M5V2T6"])).toBe("M5V 2T6");
	});

	it("prefers a form the pattern accepts, else the first that fits", () => {
		expect(fitValue(input({ pattern: "\\d{10}" }), ["(416) 555-0100", "4165550100"])).toBe(
			"4165550100",
		);
		expect(fitValue(input({ pattern: "\\d{3}" }), ["(416) 555-0100", "4165550100"])).toBe(
			"(416) 555-0100",
		);
	});

	it("ignores an invalid pattern and a malformed maxlength", () => {
		expect(fitValue(input({ pattern: "([" }), ["x"])).toBe("x");
		expect(fitValue(input({ maxlength: "0" }), ["x"])).toBe("x");
		expect(fitValue(input({ maxlength: "-3" }), ["x"])).toBe("x");
	});

	it("respects the input type", () => {
		expect(fitValue(input({ type: "email" }), ["not an email"])).toBeNull();
		expect(fitValue(input({ type: "email" }), ["jane@example.com"])).toBe("jane@example.com");
		expect(fitValue(input({ type: "number" }), ["+1 416", "1416"])).toBe("1416");
		expect(fitValue(input({ type: "date" }), ["08/15/1990", "1990-08-15"])).toBe("1990-08-15");
	});

	it("fits a textarea by its maxlength", () => {
		const box = document.createElement("textarea");
		box.setAttribute("maxlength", "10");
		expect(fitValue(box, ["1 Main St\nApt 4", "1 Main St"])).toBe("1 Main St");
	});

	it("gives nothing for no forms", () => {
		expect(fitValue(input(), [])).toBeNull();
	});
});
