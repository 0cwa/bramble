import { describe, expect, it } from "vitest";
import { birthdayParts, parseBirthday } from "./birthday";

describe("parseBirthday", () => {
	it("reads ISO dates, English month-name dates and unix seconds", () => {
		expect(parseBirthday("1990-08-23")).toBe("1990-08-23");
		expect(parseBirthday("August,23,1990")).toBe("1990-08-23");
		expect(parseBirthday("Aug,3,1990")).toBe("1990-08-03");
		expect(parseBirthday(651369600)).toBe("1990-08-23");
		expect(parseBirthday("651369600")).toBe("1990-08-23");
	});

	it("reads a numeric date whose order can only be one way", () => {
		expect(parseBirthday("23/08/1990")).toBe("1990-08-23");
		expect(parseBirthday("08/23/1990")).toBe("1990-08-23");
		expect(parseBirthday("23.08.1990")).toBe("1990-08-23");
		expect(parseBirthday("23-8-1990")).toBe("1990-08-23");
		expect(parseBirthday("1990/08/23")).toBe("1990-08-23");
		expect(parseBirthday("1990.8.3")).toBe("1990-08-03");
	});

	it("reads English month names written out", () => {
		expect(parseBirthday("23 August 1990")).toBe("1990-08-23");
		expect(parseBirthday("August 23, 1990")).toBe("1990-08-23");
		expect(parseBirthday("Aug 3 1990")).toBe("1990-08-03");
		expect(parseBirthday("3 Sept. 1990")).toBe("1990-09-03");
	});

	it("refuses what it can't read for sure", () => {
		expect(parseBirthday("08/09/1990")).toBeNull();
		expect(parseBirthday("23/08/90")).toBeNull();
		expect(parseBirthday("1990")).toBeNull();
		expect(parseBirthday("December 1990")).toBeNull();
		expect(parseBirthday("1990-02-30")).toBeNull();
		expect(parseBirthday("31/02/1990")).toBeNull();
		expect(parseBirthday("")).toBeNull();
		expect(parseBirthday("soon")).toBeNull();
	});
});

describe("birthdayParts", () => {
	it("splits a stored birthday", () => {
		expect(birthdayParts("1990-08-23")).toEqual({ y: "1990", m: "08", d: "23" });
		expect(birthdayParts("nope")).toBeNull();
	});
});
