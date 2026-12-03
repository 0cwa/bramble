import { describe, expect, it } from "vitest";
import { fitLines, splitHouseNumber, streetLines } from "./street";

describe("streetLines", () => {
	it("splits on newlines, trimming and dropping empty lines", () => {
		expect(streetLines(" 1 Main St \n\n Apt 4\r\n")).toEqual(["1 Main St", "Apt 4"]);
		expect(streetLines(undefined)).toEqual([]);
	});
});

describe("fitLines", () => {
	it("gives the last box the rest", () => {
		expect(fitLines(["1 Main St", "Apt 4", "Rear"], 2)).toEqual(["1 Main St", "Apt 4, Rear"]);
		expect(fitLines(["1 Main St", "Apt 4"], 1)).toEqual(["1 Main St, Apt 4"]);
	});

	it("leaves boxes beyond the lines empty", () => {
		expect(fitLines(["1 Main St"], 3)).toEqual(["1 Main St", "", ""]);
		expect(fitLines([], 2)).toEqual(["", ""]);
	});
});

describe("splitHouseNumber", () => {
	it("reads the number first where the country writes it first", () => {
		expect(splitHouseNumber("123 Main St", "CA")).toEqual({ name: "Main St", number: "123" });
		expect(splitHouseNumber("12, rue de la Paix", "FR")).toEqual({
			name: "rue de la Paix",
			number: "12",
		});
	});

	it("reads it last where the country writes it last", () => {
		expect(splitHouseNumber("Hauptstraße 12a", "DE")).toEqual({
			name: "Hauptstraße",
			number: "12a",
		});
		expect(splitHouseNumber("Kerkstraat 12-1", "NL")).toEqual({
			name: "Kerkstraat",
			number: "12-1",
		});
		expect(splitHouseNumber("Calle Mayor, 5", "ES")).toEqual({ name: "Calle Mayor", number: "5" });
	});

	it("gives up rather than guess", () => {
		expect(splitHouseNumber("Flat 3 The Mews", "GB")).toBeNull();
		expect(splitHouseNumber("Hauptstraße", "DE")).toBeNull();
		expect(splitHouseNumber("12 Main St 4", undefined)).toBeNull();
	});

	it("reads either end for an unknown country when only one end has a number", () => {
		expect(splitHouseNumber("Main St 4", undefined)).toEqual({ name: "Main St", number: "4" });
		expect(splitHouseNumber("4 Main St", "ZZ")).toEqual({ name: "Main St", number: "4" });
	});
});
