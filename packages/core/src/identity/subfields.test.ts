import { describe, expect, it } from "vitest";
import type { IdentityEntryData } from "../hooks/useVault";
import { newerSubfields } from "./subfields";

describe("newerSubfields", () => {
	it("lists what a newer build added to the name or the address", () => {
		const e = {
			type: "identity",
			name: "P",
			person: { first: "Ada", suffix: "Jr" },
			address: { city: "London", district: "St James's", blank: "" },
		} as unknown as IdentityEntryData;
		expect(newerSubfields(e)).toEqual([
			{ key: "person.suffix", value: "Jr" },
			{ key: "address.district", value: "St James's" },
		]);
	});
});
