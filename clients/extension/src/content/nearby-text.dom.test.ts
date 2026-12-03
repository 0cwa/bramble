/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import { inferLabel } from "./nearby-text";

const field = (html: string) => {
	document.body.innerHTML = html;
	return document.querySelector("input,select,textarea")!;
};

describe("inferLabel", () => {
	it("reads the text just before the field", () => {
		expect(inferLabel(field("<div>Postal code <input></div>"))).toBe("Postal code");
	});

	it("reads the previous cell of a table row", () => {
		expect(inferLabel(field("<table><tr><td>Postal code</td><td><input></td></tr></table>"))).toBe(
			"Postal code",
		);
	});

	it("reads the dt before a dd", () => {
		expect(inferLabel(field("<dl><dt>City</dt><dd><input></dd></dl>"))).toBe("City");
	});

	it("reads the parent's previous sibling", () => {
		expect(inferLabel(field("<div><div>Phone</div><div><input></div></div>"))).toBe("Phone");
	});

	it("never reaches past another field, and keeps it short", () => {
		expect(inferLabel(field("<div>City <input name=a><input name=b></div>"))).toBe("City");
		document.body.innerHTML = "<div>City <input name=a> <input name=b></div>";
		expect(inferLabel(document.querySelector("[name=b]")!)).toBe("");
		expect(inferLabel(field(`<div>${"x".repeat(80)} <input></div>`))).toBe("");
	});
});
