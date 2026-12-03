import { fold } from "@core/identity/fold";
import lexicon from "@core/identity/lexicon.json";
import { describe, expect, it } from "vitest";
import { compileLexicon, foldText, IDENTITY_TERMS, longestMatch } from "./identity-terms";

describe("foldText", () => {
	it("folds the way core's fold does", () => {
		for (const s of [
			"Straße",
			"Téléphone:",
			"우편번호",
			"E-Mail-Adresse",
			"Rock & Roll",
			"  Ünïcödé  ",
		]) {
			expect(foldText(s)).toBe(fold(s));
		}
		expect(foldText("Straße")).toBe("strasse");
		expect(foldText("Téléphone:")).toBe("telephone");
		expect(foldText("우편번호")).toBe("우편번호");
	});
});

describe("compileLexicon", () => {
	const terms = compileLexicon({
		slots: {
			postal: {
				strong: { en: ["postal code", "zip"], ko: ["우편번호"] },
				negative: { en: ["zip file"] },
				exact: { fr: ["cp"] },
			},
		},
	});

	it("lets a space match zero or one, and bounds ASCII terms", () => {
		const postal = terms.postal!;
		expect(postal.strong?.test("postalcode")).toBe(true);
		expect(postal.strong?.test("postal code")).toBe(true);
		expect(postal.strong?.test("zip")).toBe(true);
		expect(postal.strong?.test("zipper")).toBe(false);
		expect(postal.negative?.test("zip file")).toBe(true);
	});

	it("leaves non-ASCII terms unbounded", () => {
		expect(terms.postal!.strong?.test("우편번호 입력")).toBe(true);
	});

	it("keeps exact terms as whole labels", () => {
		expect(terms.postal!.exact.has("cp")).toBe(true);
		expect(terms.postal!.weak).toBeNull();
	});
});

describe("longestMatch", () => {
	it("finds the longest term anywhere in the text", () => {
		const phone = IDENTITY_TERMS.phone!.strong!;
		expect(longestMatch(phone, "mobile phone number")).toBe("phone number".length);
		expect(longestMatch(phone, "nothing here")).toBe(0);
	});
});

describe("the shipped lexicon", () => {
	it("compiles every slot", () => {
		const slots = Object.keys((lexicon as { slots: object }).slots);
		expect(Object.keys(IDENTITY_TERMS).sort()).toEqual(slots.sort());
	});

	it("holds folded terms only", () => {
		for (const slot of Object.values((lexicon as { slots: Record<string, object> }).slots)) {
			for (const byLang of Object.values(slot) as Record<string, string[]>[]) {
				for (const list of Object.values(byLang)) {
					for (const term of list) expect(foldText(term)).toBe(term);
				}
			}
		}
	});
});
