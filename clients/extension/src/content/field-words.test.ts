/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { fieldWords } from "./field-words";

const input = (attrs: Record<string, string>) => {
	const el = document.createElement("input");
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
};

describe("fieldWords", () => {
	it("splits names and ids at brackets, dots, underscores, dashes and dollars", () => {
		expect(fieldWords(input({ name: "billing[address][postcode]" }))).toBe(
			"billing address postcode",
		);
		expect(fieldWords(input({ id: "shippingAddress.firstName" }))).toBe(
			"shipping address first name",
		);
		expect(fieldWords(input({ name: "ctl00$Main$txtZipCode" }))).toContain("zip code");
		expect(fieldWords(input({ name: "first_name", id: "user-email" }))).toBe(
			"first name user email",
		);
	});

	it("splits a billing or shipping prefix off a run-together word", () => {
		expect(fieldWords(input({ name: "billingcity" }))).toBe("billing city");
		expect(fieldWords(input({ name: "shipzip" }))).toBe("ship zip");
		expect(fieldWords(input({ name: "username" }))).toBe("user name");
	});

	it("is empty for an unnamed field", () => {
		expect(fieldWords(input({}))).toBe("");
	});
});
