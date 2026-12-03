import { describe, expect, it } from "vitest";
import { formatAddress } from "./address-format";

describe("formatAddress", () => {
	it("writes a North American address city, region and postal code on one line", () => {
		expect(
			formatAddress(
				{
					street: "1 Main St\nApt 4",
					city: "Toronto",
					region: "ON",
					postalCode: "M5V 2T6",
					country: "CA",
				},
				"en",
			),
		).toEqual(["1 Main St", "Apt 4", "Toronto, ON M5V 2T6", "Canada"]);
	});

	it("puts the postal code before the city where the country does", () => {
		expect(
			formatAddress(
				{ street: "Hauptstraße 12", city: "Berlin", postalCode: "10115", country: "DE" },
				"de",
			),
		).toEqual(["Hauptstraße 12", "10115 Berlin", "Deutschland"]);
	});

	it("gives a UK postcode its own line", () => {
		expect(
			formatAddress(
				{ street: "10 Downing St", city: "London", postalCode: "SW1A 2AA", country: "GB" },
				"en",
			),
		).toEqual(["10 Downing St", "London", "SW1A 2AA", "United Kingdom"]);
	});

	it("writes an Australian locality line without a comma", () => {
		expect(
			formatAddress({ city: "Sydney", region: "NSW", postalCode: "2000", country: "AU" }, "en"),
		).toEqual(["Sydney NSW 2000", "Australia"]);
	});

	it("leaves out what's missing, and writes a country it couldn't resolve as given", () => {
		expect(formatAddress({ city: "Toronto" }, "en")).toEqual(["Toronto"]);
		expect(formatAddress({ city: "X", country: "Narnia" }, "en")).toEqual(["X", "Narnia"]);
		expect(formatAddress(undefined, "en")).toEqual([]);
	});
});
