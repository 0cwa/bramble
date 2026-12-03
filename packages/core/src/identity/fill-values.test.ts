import { describe, expect, it } from "vitest";
import type { IdentityIndexEntry } from "../adapters/autofill";
import { identityFillValues } from "./fill-values";

const jane: IdentityIndexEntry = {
	type: "identity",
	id: "id-1",
	name: "Jane",
	person: { title: "Dr", first: "Jane", middle: "Q", last: "García López" },
	email: "jane@example.com",
	phone: "+1 416 555 0100",
	company: "Acme",
	address: {
		street: "1 Main St\nApt 4",
		city: "Toronto",
		region: "Ontario",
		postalCode: "M5V 2T6",
		country: "CA",
	},
	birthday: "1990-08-15",
};

describe("identityFillValues", () => {
	it("returns only the families the form asks for", () => {
		expect(identityFillValues(jane, ["email"], ["en"])).toEqual({ email: "jane@example.com" });
		expect(Object.keys(identityFillValues(jane, ["name.first", "postal"], ["en"])).sort()).toEqual([
			"name",
			"postal",
		]);
	});

	it("names the country by its codes and in the page's language", () => {
		const { country } = identityFillValues(jane, ["country"], ["de"]);
		expect(country?.code).toBe("CA");
		expect(country?.candidates).toEqual(expect.arrayContaining(["CA", "CAN", "Kanada", "Canada"]));
	});

	it("gives a postal code without its space, and a ZIP+4's first five digits", () => {
		expect(identityFillValues(jane, ["postal"], ["en"]).postal).toEqual(["M5V 2T6", "M5V2T6"]);
		const zip = { ...jane, address: { ...jane.address, postalCode: "12345-6789", country: "US" } };
		expect(identityFillValues(zip, ["postal.part1"], ["en"]).postal).toEqual([
			"12345-6789",
			"12345",
		]);
	});

	it("names the birthday's month in the page's language and English", () => {
		const { birthday } = identityFillValues(jane, ["birthday.month"], ["fr"]);
		expect(birthday?.iso).toBe("1990-08-15");
		expect(birthday?.monthNames).toEqual(expect.arrayContaining(["August", "Aug", "août"]));
		expect(birthday?.monthNames).not.toContain("July");
	});

	it("splits a German street into its name and house number when a form asks for them apart", () => {
		const de = { ...jane, address: { street: "Hauptstraße 12a", country: "DE" } };
		expect(identityFillValues(de, ["street.name", "street.number"], ["de"]).street).toEqual({
			lines: ["Hauptstraße 12a"],
			name: "Hauptstraße",
			number: "12a",
		});
		expect(identityFillValues(de, ["street.line1"], ["de"]).street).toEqual({
			lines: ["Hauptstraße 12a"],
		});
	});

	it("gives the whole line as the street's name when it doesn't split", () => {
		const odd = { ...jane, address: { street: "Rural Route Box", country: "CA" } };
		expect(identityFillValues(odd, ["street.name"], ["en"]).street).toEqual({
			lines: ["Rural Route Box"],
			name: "Rural Route Box",
		});
	});

	it("composes the full name, splits two surnames, and offers the title's forms", () => {
		expect(identityFillValues(jane, ["name.full"], ["es"]).name).toEqual({
			full: "Jane Q García López",
			title: ["Dr", "Dr."],
			first: "Jane",
			middle: "Q",
			last: "García López",
			last1: "García",
			last2: "López",
		});
		const mr = { ...jane, person: { title: "Mr.", first: "John" } };
		expect(identityFillValues(mr, ["name.title"], ["de", "fr"]).name?.title).toEqual([
			"Mr.",
			"Mr",
			"Herr",
			"M.",
			"Mister",
		]);
	});

	it("keeps Mrs, Ms and Miss apart", () => {
		const title = (stored: string, langs = ["en"]) =>
			identityFillValues({ ...jane, person: { title: stored } }, ["name.title"], langs).name?.title;
		expect(title("Mrs")).toEqual(["Mrs", "Mrs."]);
		expect(title("Ms")).toEqual(["Ms", "Ms."]);
		expect(title("Miss")).toEqual(["Miss", "Miss."]);
		expect(title("Frau", ["en"])).toEqual(["Frau", "Frau.", "Ms"]);
	});

	it("carries the number as stored, without its extension", () => {
		const phone = identityFillValues(
			{ ...jane, phone: "416-555-0100 ext 22" },
			["phone"],
			["en"],
		).phone;
		expect(phone?.typed).toBe("416-555-0100");
		expect(phone?.extension).toBe("22");
	});

	it("gives the phone's forms and the region's code and name", () => {
		const values = identityFillValues(jane, ["phone", "region"], ["en"]);
		expect(values.phone?.international[0]).toBe("+1 416 555 0100");
		expect(values.phone?.areaCode).toBe("416");
		expect(values.region).toEqual(["Ontario", "ON"]);
	});

	it("leaves out a detail the identity doesn't hold", () => {
		const bare: IdentityIndexEntry = {
			type: "identity",
			id: "id-2",
			name: "Bare",
			email: "b@example.com",
		};
		expect(
			identityFillValues(
				bare,
				["name.first", "email", "country", "birthday", "street.line1"],
				["en"],
			),
		).toEqual({
			email: "b@example.com",
		});
	});
});
