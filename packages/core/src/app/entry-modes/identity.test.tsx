/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type { Entry } from "../../hooks/useVault";
import { getEntryMode, modeList } from ".";
import { identityMode } from "./identity";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const jane = {
	id: "i1",
	type: "identity",
	name: "Personal",
	person: { title: "Dr", first: "Jane", last: "Doe" },
	email: "jane@example.com",
	phone: "(416) 555-0100",
	address: {
		street: "1 Main St\nApt 4",
		city: "Toronto",
		region: "ON",
		postalCode: "M5V 2T6",
		country: "CA",
	},
	birthday: "1990-08-23",
} as unknown as Entry;

describe("identity mode", () => {
	it("is registered, and offered in the add menu's list", () => {
		expect(getEntryMode("identity")).toBe(identityMode);
		expect(modeList).toContain(identityMode);
	});

	it("names every subfield, blank ones undefined, so an edit can clear them", () => {
		const values = { ...identityMode.emptyForm({}), country: "" };
		expect(identityMode.toEntry(values)).toEqual({
			type: "identity",
			name: "",
			person: { title: undefined, first: undefined, middle: undefined, last: undefined },
			email: undefined,
			phone: undefined,
			company: undefined,
			address: {
				street: undefined,
				city: undefined,
				region: undefined,
				postalCode: undefined,
				country: undefined,
			},
			birthday: undefined,
			notes: undefined,
		});
	});

	it("round-trips an identity through its form", () => {
		const { id: _id, ...data } = jane as unknown as Record<string, unknown>;
		expect(identityMode.toEntry(identityMode.toForm(jane))).toMatchObject(data);
	});

	it("starts a new identity in the device's country", () => {
		expect(identityMode.emptyForm({}).country).toBe("US"); // happy-dom's navigator is en-US
	});

	it("lists by full name and city, with initials and four copy items", () => {
		const row = identityMode.row(jane);
		expect(row.secondary).toBe("Jane Doe · Toronto");
		expect(row.initials).toBe("JD");
		expect(row.copyItems.map((c) => c.label)).toEqual(["name", "email", "phone", "address"]);
		expect(row.copyItems[3]?.value).toBe("1 Main St\nApt 4\nToronto, ON M5V 2T6\nCanada");
	});

	it("falls back to the email, then the type, for the second line", () => {
		const bare = { id: "i2", type: "identity", name: "Work", email: "w@example.com" };
		expect(identityMode.row(bare as unknown as Entry).secondary).toBe("w@example.com");
		expect(
			identityMode.row({ id: "i3", type: "identity", name: "X" } as unknown as Entry).secondary,
		).toBe("Identity");
	});

	it("is found by its phone digits, city, postal code and country name", () => {
		const text = identityMode.searchText(jane);
		for (const term of ["4165550100", "toronto", "m5v 2t6", "canada", "jane doe"]) {
			expect(text).toContain(term);
		}
	});
});
