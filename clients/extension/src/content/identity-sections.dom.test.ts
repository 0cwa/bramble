/**
 * @vitest-environment jsdom
 */
// Which fields one pick fills, and when a form is asking about a person. docs/identities.md,
// "Sections" and "When a section is an identity form".

import type { IdentitySlot } from "@core/identity/slots";
import { afterEach, describe, expect, it } from "vitest";
import { parsePageFields, resetDomScanForTest } from "./detection";
import { identitySections } from "./identity-detect";

afterEach(() => {
	document.body.innerHTML = "";
});

const $ = (id: string) => document.getElementById(id);

const field = (id: string, label: string, attrs = "") =>
	`<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;

const countries = ["Canada", "France", "Germany", "Japan", "Mexico", "United States"]
	.map((c) => `<option>${c}</option>`)
	.join("")
	.repeat(4);

function sectionsOf(html: string): Record<string, IdentitySlot>[] {
	document.body.innerHTML = html;
	resetDomScanForTest();
	const model = parsePageFields(document, identitySections);
	return model.identity.map((s) => Object.fromEntries(s.fields.map((f) => [f.el.id, f.slot])));
}

const address = (p: string) =>
	field(`${p}f`, "First name") +
	field(`${p}l`, "Last name") +
	field(`${p}a`, "Street address") +
	field(`${p}c`, "City") +
	field(`${p}z`, "ZIP code");

describe("the gate", () => {
	it("offers nothing for a newsletter, a comment or a store locator", () => {
		expect(
			sectionsOf(`<form>${field("f", "First name")}${field("e", "Email", 'type="email"')}</form>`),
		).toEqual([]);
		expect(
			sectionsOf(
				`<form>${field("n", "Name")}${field("e", "Email", 'type="email"')}${field("w", "Website")}</form>`,
			),
		).toEqual([]);
		expect(sectionsOf(`<form>${field("z", "Postal code")}</form>`)).toEqual([]);
	});

	it("offers a shipping estimate, a contact form and a sign-up's identity fields", () => {
		expect(
			sectionsOf(
				`<form><label for="c">Country</label><select id="c">${countries}</select>${field("z", "Postal code")}</form>`,
			),
		).toEqual([{ c: "country", z: "postal" }]);
		expect(
			sectionsOf(
				`<form>${field("n", "Name")}${field("e", "Email", 'type="email"')}${field("p", "Phone", 'type="tel"')}<label for="m">Message</label><textarea id="m"></textarea></form>`,
			),
		).toEqual([{ n: "name.full", e: "email", p: "phone" }]);
		expect(
			sectionsOf(
				`<form>${field("f", "First name")}${field("l", "Last name")}${field("e", "Email", 'type="email"')}${field("pw", "Password", 'type="password" autocomplete="new-password"')}</form>`,
			),
		).toEqual([{ f: "name.first", l: "name.last", e: "email" }]);
	});

	it("never offers a sign-in", () => {
		expect(
			sectionsOf(
				`<form>${field("n", "Name")}${field("e", "Email", 'type="email"')}${field("p", "Phone", 'type="tel"')}${field("pw", "Password", 'type="password" autocomplete="current-password"')}</form>`,
			),
		).toEqual([]);
	});

	it("offers a checkout on a page-wide form whose sign-in box sits apart", () => {
		expect(
			sectionsOf(
				`<form>${field("le", "Email", 'type="email" autocomplete="username"')}${field("lp", "Password", 'type="password" autocomplete="current-password"')}<h2>Shipping</h2>${address("s")}</form>`,
			),
		).toEqual([{ sf: "name.first", sl: "name.last", sa: "street", sc: "city", sz: "postal" }]);
	});

	it("never offers a gift's section", () => {
		expect(
			sectionsOf(
				`<form>${field("r", "Recipient name")}${field("a", "Address")}${field("p", "Phone", 'type="tel"')}<label for="m">Gift message</label><textarea id="m"></textarea></form>`,
			),
		).toEqual([]);
		expect(
			sectionsOf(
				`<form><fieldset><legend>Send as a gift</legend>${address("g")}</fieldset></form>`,
			),
		).toEqual([]);
	});

	it("never offers a search form, but a box typed search alone doesn't make one", () => {
		expect(sectionsOf(`<form action="/StoreSearchCmd">${address("s")}</form>`)).toEqual([]);
		expect(
			sectionsOf(
				`<form>${address("s")}<input type="search" name="q" placeholder="Search the store"></form>`,
			),
		).toEqual([]);
		expect(
			sectionsOf(
				`<form action="/research/signup">${address("s")}${field("x", "Expiry date", 'type="search"')}</form>`,
			),
		).toEqual([{ sf: "name.first", sl: "name.last", sa: "street", sc: "city", sz: "postal" }]);
		expect(
			sectionsOf(`<form action="/flight-search/book/billinginfo/rev">${address("s")}</form>`),
		).toEqual([{ sf: "name.first", sl: "name.last", sa: "street", sc: "city", sz: "postal" }]);
	});

	it("counts no box nobody can see toward the gate", () => {
		document.body.innerHTML = `<form>${field("f", "First name")}${field("e", "Email", 'type="email"')}<input id="hp" name="phone" type="tel"><input id="tiny" name="company"></form>`;
		const box = (left: number, width: number, height: number) => () =>
			({
				x: left,
				y: 10,
				left,
				top: 10,
				width,
				height,
				right: left + width,
				bottom: 10 + height,
				toJSON: () => ({}),
			}) as DOMRect;
		($("f") as HTMLElement).getBoundingClientRect = box(10, 200, 30);
		($("e") as HTMLElement).getBoundingClientRect = box(10, 200, 30);
		($("hp") as HTMLElement).getBoundingClientRect = box(-9999, 200, 30);
		($("tiny") as HTMLElement).getBoundingClientRect = box(10, 1, 1);
		resetDomScanForTest();
		expect(parsePageFields(document, identitySections).identity).toEqual([]);
	});

	it("drops a one-time-code box from a section", () => {
		const sections = sectionsOf(
			`<form>${field("n", "Name")}${field("e", "Email", 'type="email"')}${field("p", "Phone", 'type="tel"')}<input id="otp" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></form>`,
		);
		expect(sections).toEqual([{ n: "name.full", e: "email", p: "phone" }]);
	});

	it("leaves a cardholder name out", () => {
		expect(
			sectionsOf(
				`<form>${field("n", "Name on card")}${field("e", "Email", 'type="email"')}${field("p", "Phone", 'type="tel"')}${field("a", "Address")}</form>`,
			),
		).toEqual([{ e: "email", p: "phone", a: "street" }]);
	});
});

describe("sections", () => {
	it("splits a checkout where the address repeats, the email in the first", () => {
		expect(
			sectionsOf(
				`<form>${field("e", "Email", 'type="email"')}${address("s")}${address("b")}</form>`,
			),
		).toEqual([
			{ e: "email", sf: "name.first", sl: "name.last", sa: "street", sc: "city", sz: "postal" },
			{ bf: "name.first", bl: "name.last", ba: "street", bc: "city", bz: "postal" },
		]);
	});

	it("leaves out a billing block hidden behind same-as-shipping", () => {
		expect(
			sectionsOf(`<form>${address("s")}<div style="display:none">${address("b")}</div></form>`),
		).toEqual([{ sf: "name.first", sl: "name.last", sa: "street", sc: "city", sz: "postal" }]);
	});

	it("splits at section tokens where nothing repeats", () => {
		expect(
			sectionsOf(
				'<form><input id="n" autocomplete="section-a name"><input id="e" autocomplete="section-a email"><input id="t" autocomplete="section-a tel">' +
					'<input id="s" autocomplete="section-b street-address"><input id="c" autocomplete="section-b address-level2"><input id="z" autocomplete="section-b postal-code"></form>',
			),
		).toEqual([
			{ n: "name.full", e: "email", t: "phone" },
			{ s: "street", c: "city", z: "postal" },
		]);
	});

	it("takes the mode from shipping and billing tokens", () => {
		document.body.innerHTML =
			'<form><input id="a" autocomplete="shipping street-address"><input id="c" autocomplete="shipping address-level2"><input id="z" autocomplete="shipping postal-code">' +
			'<input id="ba" autocomplete="billing street-address"><input id="bc" autocomplete="billing address-level2"><input id="bz" autocomplete="billing postal-code"></form>';
		resetDomScanForTest();
		expect(parsePageFields(document, identitySections).identity.map((s) => s.mode)).toEqual([
			"shipping",
			"billing",
		]);
	});
});
