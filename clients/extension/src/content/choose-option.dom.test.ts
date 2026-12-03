/**
 * @vitest-environment jsdom
 */
// One chooser for every dropdown: codes, then names, then names without their decorations, then
// names at the start; a tie is no match. docs/identities.md, "Choosing an option".

import { afterEach, describe, expect, it } from "vitest";
import { chooseOption } from "./choose-option";

afterEach(() => {
	document.body.innerHTML = "";
});

function select(options: [value: string, text: string][], attrs = ""): HTMLSelectElement {
	document.body.innerHTML = `<select ${attrs}>${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
	return document.querySelector("select")!;
}

describe("chooseOption", () => {
	it("takes a name without its dial code", () => {
		const sel = select([
			["", ""],
			["Canada (+1)", "Canada (+1)"],
			["United States (+1)", "United States (+1)"],
		]);
		expect(chooseOption(sel, ["CA", "CAN", "124", "Canada"])).toBe(true);
		expect(sel.value).toBe("Canada (+1)");
	});

	it("takes a code before a name", () => {
		const sel = select([
			["", "Province"],
			["ON", "Ontario"],
			["QC", "Québec"],
		]);
		expect(chooseOption(sel, ["Ontario", "ON"])).toBe(true);
		expect(sel.value).toBe("ON");
		expect(chooseOption(sel, ["Quebec"])).toBe(true);
		expect(sel.value).toBe("QC");
	});

	it("takes a name at the start of the text as a whole word", () => {
		const sel = select([
			["1", "Ontario - ON"],
			["2", "Ontarioville"],
		]);
		expect(chooseOption(sel, ["Ontario"])).toBe(true);
		expect(sel.value).toBe("1");
	});

	it("takes a name behind a flag", () => {
		const sel = select([
			["a", "🇨🇦 Canada"],
			["b", "🇫🇷 France"],
		]);
		expect(chooseOption(sel, ["France"])).toBe(true);
		expect(sel.value).toBe("b");
	});

	it("takes no value its own text contradicts", () => {
		// A list of database ids: 124 is Lithuania here, not Canada's ISO number.
		const ids = select([
			["38", "Canada"],
			["124", "Lithuania"],
		]);
		expect(chooseOption(ids, ["CA", "CAN", "124", "Canada"])).toBe(true);
		expect(ids.value).toBe("38");
		// Western Australia's code on a list of US states is Washington's.
		const states = select([
			["", "State"],
			["WA", "Washington"],
			["NY", "New York"],
		]);
		expect(chooseOption(states, ["WA", "Western Australia"])).toBe(false);
		expect(states.value).toBe("");
		// Months counted from zero: 3 is April here, not March.
		const months = select([
			["2", "March"],
			["3", "April"],
		]);
		expect(chooseOption(months, ["03", "3", "March", "Mar"])).toBe(true);
		expect(months.value).toBe("2");
	});

	it("doesn't take a longer hyphenated name for a name", () => {
		const sel = select([
			["GW", "Guinea-Bissau"],
			["GQ", "Equatorial Guinea"],
		]);
		expect(chooseOption(sel, ["Guinea"])).toBe(false);
	});

	it("leaves a tie alone", () => {
		const sel = select([
			["", ""],
			["GA", "Georgia"],
			["GE", "Georgia"],
		]);
		expect(chooseOption(sel, ["Georgia"])).toBe(false);
		expect(sel.value).toBe("");
	});

	it("never chooses a placeholder, and leaves a select with nothing to offer alone", () => {
		const sel = select([
			["", "Select…"],
			["x", "Mexico"],
		]);
		expect(chooseOption(sel, ["Select…", ""])).toBe(false);
		expect(chooseOption(select([]), ["CA"])).toBe(false);
	});

	it("reads a card month by value or by its leading number", () => {
		const byValue = select([
			["01", "01"],
			["04", "04"],
		]);
		expect(chooseOption(byValue, ["04", "4"])).toBe(true);
		expect(byValue.value).toBe("04");
		const byText = select([
			["m1", "01 - January"],
			["m4", "04 - April"],
		]);
		expect(chooseOption(byText, ["04", "4"])).toBe(true);
		expect(byText.value).toBe("m4");
	});

	it("tells the page with input and change, as a person's choice would", () => {
		const sel = select([
			["", ""],
			["ON", "Ontario"],
		]);
		const seen: string[] = [];
		sel.addEventListener("input", () => seen.push("input"));
		sel.addEventListener("change", () => seen.push("change"));
		chooseOption(sel, ["ON", "Ontario"]);
		expect(seen).toEqual(["input", "change"]);
	});
});
