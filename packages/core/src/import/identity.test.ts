import { describe, expect, it } from "vitest";
import { toIdentity } from "./identity";

const ctx = { name: "Personal", langs: ["en"] };

describe("toIdentity", () => {
	it("maps each source key to its part of the identity", () => {
		const out = toIdentity(
			{
				firstName: "Ada",
				lastName: "Lovelace",
				title: "Dr",
				email: "ada@example.com",
				phone: "+44 20 7946 0000",
				company: "Analytical Engines",
				address1: "12 St James's Square",
				address2: "Flat 2",
				city: "London",
				state: "Greater London",
				postalCode: "SW1Y 4JH",
				country: "United Kingdom",
			},
			{
				title: "title",
				first: "firstName",
				last: "lastName",
				email: ["email"],
				phone: ["phone"],
				company: ["company"],
				street: ["address1", "address2"],
				city: "city",
				region: ["state"],
				postalCode: "postalCode",
				country: "country",
			},
			ctx,
		);
		expect(out).toEqual({
			type: "identity",
			name: "Personal",
			person: { title: "Dr", first: "Ada", last: "Lovelace" },
			email: "ada@example.com",
			phone: "+44 20 7946 0000",
			company: "Analytical Engines",
			address: {
				street: "12 St James's Square\nFlat 2",
				city: "London",
				region: "Greater London",
				postalCode: "SW1Y 4JH",
				country: "GB",
			},
		});
	});

	it("keeps everything it doesn't map as custom fields, in order, hiding document numbers", () => {
		const out = toIdentity(
			{ firstName: "Ada", username: "ada", ssn: "123-45-6789", website: "https://x" },
			{ first: "firstName", hidden: ["ssn"] },
			ctx,
		);
		expect(out.customFields).toEqual([
			{ key: "username", value: "ada" },
			{ key: "ssn", value: "123-45-6789", hidden: true },
			{ key: "website", value: "https://x" },
		]);
	});

	it("keeps a second email or phone as a custom field", () => {
		const out = toIdentity(
			{ email: "", workEmail: "w@b", phone: "1", mobile: "2" },
			{ email: ["email", "workEmail"], phone: ["phone", "mobile"] },
			ctx,
		);
		expect(out.email).toBe("w@b");
		expect(out.phone).toBe("1");
		expect(out.customFields).toEqual([{ key: "mobile", value: "2" }]);
	});

	it("splits a full name when the parts are missing", () => {
		const out = toIdentity(
			{ fullName: "Maria de la Cruz" },
			{ full: "fullName", first: "first" },
			ctx,
		);
		expect(out.person).toEqual({ first: "Maria", last: "de la Cruz" });
	});

	it("keeps a country it can't resolve as written", () => {
		const out = toIdentity({ country: "Narnia" }, { country: "country" }, ctx);
		expect(out.address).toEqual({ country: "Narnia" });
	});

	it("keeps a birthday it can't read as a custom field", () => {
		expect(toIdentity({ birthday: "1990-08-23" }, { birthday: "birthday" }, ctx).birthday).toBe(
			"1990-08-23",
		);
		const out = toIdentity({ birthday: "08/09/1990" }, { birthday: "birthday" }, ctx);
		expect(out.birthday).toBeUndefined();
		expect(out.customFields).toEqual([{ key: "birthday", value: "08/09/1990" }]);
	});

	it("writes a title it knows as it is usually written, and any other as typed", () => {
		const title = (t: string) => toIdentity({ t }, { title: "t" }, ctx).person?.title;
		expect([
			title("MR"),
			title("mrs"),
			title("MS"),
			title("mlle"),
			title("Dr."),
			title("Herr"),
		]).toEqual(["Mr", "Mrs", "Ms", "Mlle", "Dr.", "Herr"]);
	});

	it("keeps a full name that says more than its parts", () => {
		const map = { full: "fullName", first: "first", last: "last" };
		const longer = toIdentity(
			{ fullName: "Ada King, Countess of Lovelace", first: "Ada", last: "Lovelace" },
			map,
			ctx,
		);
		expect(longer.customFields).toEqual([
			{ key: "fullName", value: "Ada King, Countess of Lovelace" },
		]);
		const same = toIdentity(
			{ fullName: "Lovelace, Ada", first: "Ada", last: "Lovelace" },
			map,
			ctx,
		);
		expect(same.customFields).toBeUndefined();
	});

	it("reads a country named in any language the app speaks", () => {
		const country = (c: string) =>
			toIdentity({ c }, { country: "c" }, { name: "Personal" }).address?.country;
		expect([
			country("Deutschland"),
			country("Allemagne"),
			country("독일"),
			country("Narnia"),
		]).toEqual(["DE", "DE", "DE", "Narnia"]);
	});

	it("names the custom fields it keeps the way the source app shows them", () => {
		const out = toIdentity(
			{ first: "Ada", passportNumber: "P1", xHandle: "@ada", other: "x" },
			{
				first: "first",
				hidden: ["passportNumber"],
				labels: { passportNumber: "Passport number", xHandle: "X handle" },
			},
			ctx,
		);
		expect(out.customFields).toEqual([
			{ key: "Passport number", value: "P1", hidden: true },
			{ key: "X handle", value: "@ada" },
			{ key: "other", value: "x" },
		]);
	});

	it("leaves out parts it has nothing for", () => {
		expect(toIdentity({ email: "a@b" }, { email: ["email"], first: "first" }, ctx)).toEqual({
			type: "identity",
			name: "Personal",
			email: "a@b",
		});
	});
});
