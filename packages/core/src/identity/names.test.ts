import { describe, expect, it } from "vitest";
import { fullName, splitFullName, splitSurnames } from "./names";

describe("fullName", () => {
	it("joins first, middle and last with spaces", () => {
		expect(fullName({ first: "Jane", middle: "Q", last: "Doe" })).toBe("Jane Q Doe");
		expect(fullName({ first: "Jane", last: "Doe" })).toBe("Jane Doe");
		expect(fullName({ first: "Cher" })).toBe("Cher");
	});

	it("writes a name in Han, kana or Hangul family first, with no space", () => {
		expect(fullName({ first: "太郎", last: "山田" })).toBe("山田太郎");
		expect(fullName({ first: "길동", last: "홍" })).toBe("홍길동");
	});

	it("leaves the title out and copes with nothing", () => {
		expect(fullName({ title: "Dr", first: "Ada", last: "Lovelace" })).toBe("Ada Lovelace");
		expect(fullName(undefined)).toBe("");
		expect(fullName({ first: "  ", last: "" })).toBe("");
	});
});

describe("splitFullName", () => {
	it("takes the last word as the last name", () => {
		expect(splitFullName("Jane Doe")).toEqual({ first: "Jane", last: "Doe" });
		expect(splitFullName("Jane Q Doe")).toEqual({ first: "Jane Q", last: "Doe" });
	});

	it("keeps a surname's particles with it", () => {
		expect(splitFullName("Maria de la Cruz")).toEqual({ first: "Maria", last: "de la Cruz" });
		expect(splitFullName("Ludwig van Beethoven")).toEqual({
			first: "Ludwig",
			last: "van Beethoven",
		});
	});

	it("puts a single word in first", () => {
		expect(splitFullName("Cher")).toEqual({ first: "Cher" });
		expect(splitFullName("  ")).toEqual({});
	});
});

describe("splitSurnames", () => {
	it("splits two surnames at the first space", () => {
		expect(splitSurnames("García López")).toEqual(["García", "López"]);
		expect(splitSurnames("García de la Vega")).toEqual(["García", "de la Vega"]);
		expect(splitSurnames("García")).toEqual(["García", ""]);
	});
});
