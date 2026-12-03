import { describe, expect, it } from "vitest";
import { phoneForms } from "./phone";

describe("phoneForms", () => {
	it("gives a North American number every form forms ask for", () => {
		expect(phoneForms("(416) 555-0100", "CA")).toEqual({
			international: ["+1 (416) 555-0100", "+14165550100"],
			national: ["(416) 555-0100", "4165550100"],
			countryCode: ["+1", "1"],
			areaCode: "416",
			local: "5550100",
			localPrefix: "555",
			localSuffix: "0100",
		});
	});

	it("adds the trunk prefix for the national form and drops it for the international one", () => {
		expect(phoneForms("+44 20 7946 0000", "GB")?.national).toEqual([
			"020 7946 0000",
			"02079460000",
		]);
		expect(phoneForms("020 7946 0000", "GB")?.international).toEqual([
			"+44 20 7946 0000",
			"+442079460000",
		]);
		expect(phoneForms("8 916 123-45-67", "RU")?.international[1]).toBe("+79161234567");
		expect(phoneForms("+36 30 123 4567", "HU")?.national[1]).toBe("06301234567");
	});

	it("keeps Italy's leading 0 in the international form", () => {
		expect(phoneForms("06 6982 0000", "IT")?.international[1]).toBe("+390669820000");
		expect(phoneForms("+39 06 6982 0000", "IT")?.national[1]).toBe("0669820000");
	});

	it("reads a country with no trunk prefix as it is", () => {
		expect(phoneForms("+65 6123 4567", "SG")?.national).toEqual(["6123 4567", "61234567"]);
	});

	it("takes the calling code from the number over the country", () => {
		expect(phoneForms("+48404505606", "PL")).toMatchObject({ countryCode: ["+48", "48"] });
		expect(phoneForms("+48404505606", "CA")).toMatchObject({ countryCode: ["+48", "48"] });
		expect(phoneForms("+48404505606", undefined)?.national[1]).toBe("0404505606");
	});

	it("drops a North American number's leading 1", () => {
		expect(phoneForms("1-416-555-0100", "US")).toMatchObject({
			areaCode: "416",
			national: ["416-555-0100", "4165550100"],
		});
	});

	it("keeps an extension out of every other form", () => {
		const forms = phoneForms("+1 416 555 0100 ext. 12", "CA");
		expect(forms?.extension).toBe("12");
		expect(forms?.national[1]).toBe("4165550100");
		expect(forms?.international[0]).toBe("+1 416 555 0100");
		expect(phoneForms("416-555-0100 x7", "CA")?.extension).toBe("7");
	});

	it("has no international form without a calling code", () => {
		expect(phoneForms("555 0100", undefined)).toEqual({
			international: [],
			national: ["555 0100", "5550100"],
			countryCode: [],
		});
	});

	it("has nothing for a value with no digits", () => {
		expect(phoneForms("", "CA")).toBeNull();
		expect(phoneForms("call me", "CA")).toBeNull();
	});
});
