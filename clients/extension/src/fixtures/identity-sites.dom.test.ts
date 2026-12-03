/**
 * @vitest-environment jsdom
 */
// Identity detection on real pages, captured live (each file's first comment says from where):
// every field one pick fills, in order, and the pages it must leave alone. docs/identities.md,
// "Detecting an identity form".

import type { IdentitySlot } from "@core/identity/slots";
import { beforeEach, describe, expect, it } from "vitest";
import {
	createScan,
	type PageFieldModel,
	parsePageFields,
	resetDomScanForTest,
} from "../content/detection";
import { classifyFields, identitySections } from "../content/identity-detect";
import { loadFixture } from "./load";

const pages = import.meta.glob<string>("./sites/*.html", {
	eager: true,
	query: "?raw",
	import: "default",
});

beforeEach(() => {
	document.body.innerHTML = "";
	document.documentElement.lang = "";
});

function load(name: string): PageFieldModel {
	loadFixture(name);
	document.documentElement.lang =
		/<html lang="([^"]*)"/.exec(pages[`./sites/${name}.html`] ?? "")?.[1] ?? "";
	resetDomScanForTest();
	return parsePageFields(document, identitySections);
}

const key = (el: Element) => el.getAttribute("name") || el.id;

function sections(model: PageFieldModel): [string, IdentitySlot][][] {
	return model.identity.map((s) =>
		s.fields.map((f): [string, IdentitySlot] => [key(f.el), f.slot]),
	);
}

const shopifyCanada: [string, IdentitySlot][] = [
	["email", "email"],
	["countryCode", "country"],
	["firstName", "name.first"],
	["lastName", "name.last"],
	["company", "company"],
	["address1", "street.line1"],
	["address2", "street.line2"],
	["city", "city"],
	["zone", "region"],
	["postalCode", "postal"],
	["phone", "phone.national"],
];

describe("checkouts", () => {
	it("reads a Shopify checkout in Canada as one shipping section, its autofill honeypots left out", () => {
		const model = load("shopify-checkout-ca");
		expect(sections(model)).toEqual([shopifyCanada]);
		expect(model.identity[0]?.mode).toBe("shipping");
		expect(model.identity[0]?.fields.some((f) => f.el.hasAttribute("data-autofill-honeypot"))).toBe(
			false,
		);
	});

	it("reads the same checkout in French", () => {
		expect(sections(load("fr-shopify-checkout"))).toEqual([shopifyCanada]);
	});

	it("reads a German checkout, street and house number in one box and a second mobile number", () => {
		expect(sections(load("de-shopify-checkout"))).toEqual([
			[
				["email", "email"],
				["countryCode", "country"],
				["firstName", "name.first"],
				["lastName", "name.last"],
				["company", "company"],
				["address1", "street"],
				["postalCode", "postal"],
				["city", "city"],
				["phone", "phone.national"],
				["phone", "phone"],
			],
		]);
	});

	it("reads a BigCommerce checkout's shipping step", () => {
		expect(sections(load("bigcommerce-checkout"))).toEqual([
			[
				["shippingAddress.countryCode", "country"],
				["shippingAddress.firstName", "name.first"],
				["shippingAddress.lastName", "name.last"],
				["shippingAddress.address1", "street.line1"],
				["shippingAddress.address2", "street.line2"],
				["shippingAddress.company", "company"],
				["shippingAddress.city", "city"],
				["shippingAddress.stateOrProvinceCode", "region"],
				["shippingAddress.postalCode", "postal"],
				["shippingAddress.phone", "phone"],
			],
		]);
	});

	it("reads what Stripe's address frame shows before an address is picked", () => {
		const model = load("stripe-address-frame");
		expect(sections(model)).toEqual([
			[
				["name", "name.full"],
				["country", "country"],
				["addressLine1", "street.line1"],
			],
		]);
		expect(model.identity[0]?.mode).toBe("shipping");
	});
});

describe("sign-ups", () => {
	it("reads Rakuten's sign-up, never its kana boxes", () => {
		const model = load("ja-furigana");
		expect(sections(model)).toEqual([
			[
				["email", "email"],
				["email2", "email.confirm"],
				["lname", "name.last"],
				["fname", "name.first"],
			],
		]);
		const readings = classifyFields(createScan(document));
		for (const name of ["lname_kana", "fname_kana", "u", "p"]) {
			const el = document.querySelector(`[name="${name}"]`) as HTMLInputElement;
			expect([name, readings.get(el)?.slot ?? null]).toEqual([name, null]);
		}
	});

	it("reads Roblox's birthday selects, and offers nothing for a birthday alone", () => {
		const model = load("signup-birthday-selects");
		expect(sections(model)).toEqual([]);
		const readings = classifyFields(createScan(document));
		const slots = ["birthdayMonth", "birthdayDay", "birthdayYear"].map(
			(name) => readings.get(document.querySelector(`[name="${name}"]`) as HTMLSelectElement)?.slot,
		);
		expect(slots).toEqual(["birthday.month", "birthday.day", "birthday.year"]);
	});
});

describe("pages it leaves alone", () => {
	it("offers nothing on a people search or a store locator", () => {
		expect(sections(load("people-search"))).toEqual([]);
		expect(sections(load("store-locator"))).toEqual([]);
	});
});
