/**
 * @vitest-environment jsdom
 */
import type { IdentitySlot } from "@core/identity/slots";
import { afterEach, describe, expect, it } from "vitest";
import { createScan, resetDomScanForTest } from "./detection";
import { classifyFields, selectWidget } from "./identity-detect";

afterEach(() => {
	document.body.innerHTML = "";
});

function slotsOf(html: string): Record<string, IdentitySlot | null> {
	document.body.innerHTML = `<form>${html}</form>`;
	resetDomScanForTest();
	const found = classifyFields(createScan(document));
	const out: Record<string, IdentitySlot | null> = {};
	for (const el of document.querySelectorAll("input, select, textarea")) {
		out[el.id] = found.get(el as HTMLInputElement)?.slot ?? null;
	}
	return out;
}

const thisYear = new Date().getFullYear();
const years = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => `<option>${from + i}</option>`).join("");
const numbers = (n: number) =>
	Array.from({ length: n }, (_, i) => `<option>${i + 1}</option>`).join("");
const months = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
]
	.map((m) => `<option>${m}</option>`)
	.join("");

describe("classifyFields", () => {
	it("takes a token over a label", () => {
		expect(
			slotsOf('<label for="a">Email</label><input id="a" autocomplete="family-name">'),
		).toEqual({
			a: "name.last",
		});
	});

	it("reads a select of honorifics as the title, ignoring an email token on it", () => {
		expect(
			slotsOf(
				'<label for="s">Title</label><select id="s" autocomplete="email"><option></option><option>Mr</option><option>Ms</option><option>Dr</option></select>' +
					'<label for="f">First name</label><input id="f">',
			),
		).toEqual({ s: "name.title", f: "name.first" });
	});

	it("leaves a Title box that isn't a name's honorific alone", () => {
		expect(
			slotsOf(
				'<label for="t">Title</label><input id="t"><label for="e">Email</label><input id="e" type="email">',
			),
		).toEqual({ t: null, e: "email" });
	});

	it("reads a 3-3-4 run of phone boxes as area code, prefix and line number", () => {
		expect(
			slotsOf(
				'<label for="p1">Phone</label><input id="p1" type="tel" maxlength="3"><input id="p2" type="tel" maxlength="3"><input id="p3" type="tel" maxlength="4">',
			),
		).toEqual({ p1: "phone.areaCode", p2: "phone.localPrefix", p3: "phone.localSuffix" });
	});

	it("reads day, month and year selects under a date of birth", () => {
		expect(
			slotsOf(
				`<label for="d">Date of birth</label><select id="d"><option>Day</option>${numbers(31)}</select>` +
					`<select id="m"><option>Month</option>${months}</select>` +
					`<select id="y"><option>Year</option>${years(1920, thisYear)}</select>`,
			),
		).toEqual({ d: "birthday.day", m: "birthday.month", y: "birthday.year" });
	});

	it("doesn't take a select of future years for a birthday", () => {
		expect(slotsOf(`<select id="y">${years(thisYear, thisYear + 15)}</select>`)).toEqual({
			y: null,
		});
	});

	it("leaves credential, payment and search fields alone", () => {
		expect(
			slotsOf(
				'<input id="u" autocomplete="username"><input id="c" autocomplete="cc-name"><input id="q" type="search" name="name">',
			),
		).toEqual({ u: null, c: null, q: null });
	});

	it("leaves a name beside a card's fields to the card, in any language", () => {
		const field = (id: string, label: string) =>
			`<label for="${id}">${label}</label><input id="${id}">`;
		expect(
			slotsOf(
				field("e", "メールアドレス") +
					field("n", "名前（フルネーム）") +
					field("c", "カード番号") +
					field("x", "有効期限"),
			),
		).toEqual({ e: "email", n: null, c: null, x: null });
	});

	it("keeps the billing names that follow a card's fields", () => {
		const field = (id: string, label: string) =>
			`<label for="${id}">${label}</label><input id="${id}">`;
		expect(
			slotsOf(
				field("c", "Card number") +
					field("x", "Expiration date") +
					field("v", "Security code") +
					field("f", "First name") +
					field("l", "Last name") +
					field("a", "Address"),
			),
		).toEqual({ c: null, x: null, v: null, f: "name.first", l: "name.last", a: "street" });
	});

	it("reads a list of countries as the country whatever its id says", () => {
		const countries = ["Canada", "France", "Germany", "Japan", "Mexico", "United States"]
			.map((c) => `<option>${c}</option>`)
			.join("");
		expect(
			slotsOf(
				`<label for="f">First name</label><input id="f"><select id="country-cc-guest">${countries.repeat(4)}</select>`,
			),
		).toEqual({ f: "name.first", "country-cc-guest": "country" });
	});

	it("keeps the surnames before an ID document's fields named card", () => {
		expect(
			slotsOf(
				'<label for="nm">Nombre</label><input id="nm" name="SignupForm[name]">' +
					'<label for="s1">Primer apellido</label><input id="s1" name="SignupForm[surname]">' +
					'<label for="s2">Segundo apellido</label><input id="s2" name="SignupForm[second_surname]">' +
					'<label for="t">Documento</label><input id="t" name="SignupForm[card_type]">' +
					'<label for="d">Número de documento</label><input id="d" name="SignupForm[card_number]">',
			),
		).toEqual({ nm: "name.first", s1: "name.last1", s2: "name.last2", t: null, d: null });
	});

	it("reads a whole-word id like a whole label, but not a one-letter id", () => {
		expect(
			slotsOf(
				'<label for="n">Nombre</label><input id="n"><label for="s">Apellidos</label><input id="s">' +
					'<input id="e" type="email">',
			),
		).toEqual({ n: "name.first", s: "name.last", e: "email" });
		expect(
			slotsOf(
				'<label for="f">First name</label><input id="f"><input id="mi" maxlength="1">' +
					'<label for="l">Last name</label><input id="l">',
			),
		).toEqual({ f: "name.first", mi: "name.middleInitial", l: "name.last" });
	});

	it("keeps a name beside a lone loyalty card number", () => {
		const field = (id: string, label: string) =>
			`<label for="${id}">${label}</label><input id="${id}">`;
		expect(
			slotsOf(
				field("f", "First name") + field("l", "Last name") + field("c", "Loyalty card number"),
			),
		).toEqual({ f: "name.first", l: "name.last", c: null });
	});

	it("reads a ZIP code box typed tel as the postal code", () => {
		expect(
			slotsOf(
				'<label for="z">ZIP code</label><input id="z" type="tel"><label for="p">Phone</label><input id="p" type="tel">',
			),
		).toEqual({ z: "postal", p: "phone" });
	});

	it("reads the text beside an unlabelled field before its id", () => {
		expect(
			slotsOf(
				'<table><tr><td>Company</td><td><input id="c" name="address2"></td></tr>' +
					'<tr><td>Address</td><td><input id="a" name="addr"></td></tr></table>',
			),
		).toEqual({ c: "company", a: "street" });
	});

	it("reads a phone's part in an id before the phone", () => {
		expect(
			slotsOf('<label for="p">Phone</label><input id="p" type="tel"><input id="phoneExt">'),
		).toEqual({
			p: "phone",
			phoneExt: "phone.extension",
		});
	});

	it("reads a phone that includes its area code as the whole number", () => {
		expect(
			slotsOf(
				'<label for="d">Day phone (incl. area code)</label><input id="d"><label for="e">Email</label><input id="e" type="email">',
			),
		).toEqual({ d: "phone", e: "email" });
	});

	it("reads a field by its own label before its container's words", () => {
		expect(
			slotsOf(
				'<label for="y">Année</label><input id="y" name="retrieveBookingByLastname.Year">' +
					'<label for="l">Nom de famille</label><input id="l" name="retrieveBookingByLastname.LastName">' +
					'<input id="e" type="email">',
			),
		).toEqual({ y: null, l: "name.last", e: "email" });
	});

	it("numbers street lines only up to three", () => {
		const field = (id: string, label: string) =>
			`<label for="${id}">${label}</label><input id="${id}">`;
		expect(
			slotsOf(
				field("a1", "Address line 1") +
					field("a2", "Address line 2") +
					field("a3", "Address line 3") +
					field("a4", "Address line 4") +
					field("a5", "Address line 5"),
			),
		).toEqual({ a1: "street.line1", a2: "street.line2", a3: "street.line3", a4: null, a5: null });
	});

	it("keeps a labelled second line whose name ends in 1", () => {
		expect(
			slotsOf(
				'<label for="s">Street address</label><input id="s">' +
					'<label for="x">Apartment, Building, Floor, Etc</label><input id="x" name="fstreetAddr1">',
			),
		).toEqual({ s: "street.line1", x: "street.line2" });
	});

	it("reads a street beside its house number as the street's name", () => {
		const field = (id: string, label: string) =>
			`<label for="${id}">${label}</label><input id="${id}">`;
		expect(slotsOf(field("s", "Endereço") + field("n", "Número") + field("c", "Cidade"))).toEqual({
			s: "street.name",
			n: "street.number",
			c: "city",
		});
	});

	it("reads a prefix box as a phone's, not a title", () => {
		expect(
			slotsOf(
				'<input id="HomePrefix" maxlength="3"><label for="f">First name</label><input id="f"><label for="l">Last name</label><input id="l">',
			),
		).toEqual({ HomePrefix: null, f: "name.first", l: "name.last" });
	});

	it("leaves out an autofill honeypot hidden from people", () => {
		expect(
			slotsOf(
				'<label for="a">Address</label><input id="a" autocomplete="shipping address-line1">' +
					'<input id="h" aria-hidden="true" tabindex="-1" data-autofill-honeypot="true" autocomplete="shipping address-line1">' +
					'<div aria-hidden="true"><input id="t" autocomplete="shipping postal-code"></div>',
			),
		).toEqual({ a: "street.line1", h: null, t: null });
	});

	it("reads a select a dropdown widget hid behind its own control", () => {
		expect(
			slotsOf(
				'<label for="a">Address</label><input id="a" autocomplete="address-line1">' +
					'<span><select id="s" aria-hidden="true" tabindex="-1" class="select2-hidden-accessible" autocomplete="address-level1"><option value="">Province</option><option value="ON">Ontario</option></select>' +
					'<span class="select2-container"><span role="combobox" aria-expanded="false">Province</span></span></span>',
			),
		).toEqual({ a: "street.line1", s: "region" });
	});

	it("takes a calling-code token on a select", () => {
		expect(
			slotsOf(
				'<select id="dial" autocomplete="tel-country-code"><option>+1</option><option>+44</option></select>',
			),
		).toEqual({ dial: "phone.countryCode" });
	});

	it("reads a tel box as a phone only when what people read on it says phone, or nothing", () => {
		expect(
			slotsOf(
				'<label for="v">Verification code</label><input id="v" type="tel">' +
					'<label for="pin">PIN</label><input id="pin" type="tel">' +
					'<label for="acct">Account number</label><input id="acct" type="tel">' +
					'<label for="m">Mobile</label><input id="m" type="tel">' +
					'<input id="x" type="tel" placeholder="(555) 555-5555">',
			),
		).toEqual({ v: null, pin: null, acct: null, m: "phone", x: "phone" });
	});

	it("knows a dropdown widget's select by how it is hidden and what sits beside it", () => {
		document.body.innerHTML =
			'<span><select id="a" aria-hidden="true" tabindex="-1"></select><span class="select2-container"><span role="combobox"></span></span></span>' +
			'<div><select id="b"></select><div class="lookup"><input role="combobox"></div></div>' +
			'<div><select id="c" tabindex="-1"></select><p>Pick one</p><span role="combobox"></span></div>';
		const el = (id: string) => document.getElementById(id) as HTMLSelectElement;
		expect(selectWidget(el("a"))).not.toBeNull();
		expect(selectWidget(el("b"))).toBeNull();
		expect(selectWidget(el("c"))).toBeNull();
	});

	it("reads an unlabelled email box by its type", () => {
		expect(slotsOf('<input id="e" type="email">')).toEqual({ e: "email" });
	});

	it("marks a confirmation email", () => {
		expect(
			slotsOf(
				'<label for="a">Email</label><input id="a" type="email"><label for="b">Confirm email</label><input id="b" type="email">',
			),
		).toEqual({ a: "email", b: "email.confirm" });
	});
});
