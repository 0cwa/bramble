import { describe, expect, it } from "vitest";
import { parseAutocomplete } from "./autocomplete-token";

describe("parseAutocomplete", () => {
	it("reads the section, the shipping or billing mode, the contact kind and the field", () => {
		expect(parseAutocomplete("section-a shipping tel-national")).toEqual({
			section: "a",
			mode: "shipping",
			field: "tel-national",
		});
		expect(parseAutocomplete("billing street-address webauthn")?.field).toBe("street-address");
		expect(parseAutocomplete("work email")).toEqual({ contact: "work", field: "email" });
		expect(parseAutocomplete("  Given-Name  ")).toEqual({ field: "given-name" });
	});

	it("says nothing for what the grammar rejects", () => {
		for (const value of [
			null,
			"",
			"on",
			"off",
			"nope",
			"tel shipping",
			"work given-name",
			"shipping billing email",
			"a b c d e",
		]) {
			expect(parseAutocomplete(value)).toBeNull();
		}
	});
});
