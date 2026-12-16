import { describe, expect, it } from "vitest";
import type { CustomField } from "../hooks/useVault";
import {
	codesOf,
	combineUsedMarks,
	fieldKind,
	fillUsername,
	loginIdOf,
	nextUnusedCode,
	parseRecoveryCodes,
	setCodeUsed,
} from "./custom-fields";

const codes = (value: string, used?: string[]): CustomField => ({
	key: "Recovery codes",
	value,
	hidden: true,
	type: "codes",
	...(used ? { used } : {}),
});

describe("parseRecoveryCodes", () => {
	it("keeps a code with one space in it whole and strips numbering", () => {
		const text = [
			"Your backup codes",
			"1. 8471 2290",
			"2. 3306 5918",
			"3. 6620 1475",
			"Keep these somewhere safe.",
		].join("\n");
		expect(parseRecoveryCodes(text)).toEqual({
			codes: ["8471 2290", "3306 5918", "6620 1475"],
			skipped: ["Your backup codes", "Keep these somewhere safe."],
		});
	});

	it("splits a line at commas, semicolons and wide gaps", () => {
		expect(
			parseRecoveryCodes("k7pq-2mzx, 9w4r-hh3d;t2yb-8ncv    p6ue-41sa\tq1we-rty2").codes,
		).toEqual(["k7pq-2mzx", "9w4r-hh3d", "t2yb-8ncv", "p6ue-41sa", "q1we-rty2"]);
	});

	it("strips bullets and other numbering styles", () => {
		expect(parseRecoveryCodes("- aaaa1\n• bbbb2\n3) cccc3\n#4 dddd4\n* eeee5").codes).toEqual([
			"aaaa1",
			"bbbb2",
			"cccc3",
			"dddd4",
			"eeee5",
		]);
	});

	it("keeps codes with no digit when they share the list's shape", () => {
		expect(parseRecoveryCodes("qwtxzrbn\na1b2c3d4\nk9m2p4x7").codes).toEqual([
			"qwtxzrbn",
			"a1b2c3d4",
			"k9m2p4x7",
		]);
	});

	it("keeps a repeated code once", () => {
		expect(parseRecoveryCodes("aaaa-1111\nbbbb-2222\naaaa-1111").codes).toEqual([
			"aaaa-1111",
			"bbbb-2222",
		]);
	});

	it("takes a single code", () => {
		expect(parseRecoveryCodes("  ABCD-EFGH-1234-5678  ")).toEqual({
			codes: ["ABCD-EFGH-1234-5678"],
			skipped: [],
		});
	});

	it("reads nothing from blank text", () => {
		expect(parseRecoveryCodes(" \n\n ")).toEqual({ codes: [], skipped: [] });
	});
});

// The values handed out for testing by hand, as they read.
describe("parseRecoveryCodes, pastes from real lists", () => {
	it("a numbered list with blank lines, a heading and a closing line", () => {
		const text = [
			"Your backup codes",
			"",
			"1. 8471 2290",
			"2. 3306 5918",
			"3. 6620 1475",
			"4. 9054 7731",
			"5. 1188 4062",
			"6. 5293 0846",
			"7. 4410 9327",
			"8. 7765 2018",
			"9. 3392 6604",
			"10. 2057 8813",
			"",
			"Keep these somewhere safe.",
		].join("\n");
		expect(parseRecoveryCodes(text)).toEqual({
			codes: [
				"8471 2290",
				"3306 5918",
				"6620 1475",
				"9054 7731",
				"1188 4062",
				"5293 0846",
				"4410 9327",
				"7765 2018",
				"3392 6604",
				"2057 8813",
			],
			skipped: ["Your backup codes", "Keep these somewhere safe."],
		});
	});

	it("a plain list", () => {
		const codes = [
			"a1b2c-3d4e5",
			"f6a7b-8c9d0",
			"1e2f3-a4b5c",
			"6d7e8-f9a0b",
			"c1d2e-3f4a5",
			"b6c7d-8e9f0",
			"0a1b2-c3d4e",
			"5f6a7-b8c9d",
		];
		expect(parseRecoveryCodes(codes.join("\n"))).toEqual({ codes, skipped: [] });
	});

	it("one line of codes and commas", () => {
		expect(
			parseRecoveryCodes("k7pq-2mzx, 9w4r-hh3d, t2yb-8ncv, p6ue-41sa, q1we-rty2, z9xc-vbn3"),
		).toEqual({
			codes: ["k7pq-2mzx", "9w4r-hh3d", "t2yb-8ncv", "p6ue-41sa", "q1we-rty2", "z9xc-vbn3"],
			skipped: [],
		});
	});

	it("bullets under a heading, some codes without a digit", () => {
		const text =
			"Recovery codes for example.org:\n• qwtxzrbn\n• a1b2c3d4\n• k9m2p4x7\n• m3n4b5v6\n• lkjhgfds";
		expect(parseRecoveryCodes(text)).toEqual({
			codes: ["qwtxzrbn", "a1b2c3d4", "k9m2p4x7", "m3n4b5v6", "lkjhgfds"],
			skipped: ["Recovery codes for example.org:"],
		});
	});

	it("two columns", () => {
		const text = "aaaa-1111    bbbb-2222\ncccc-3333    dddd-4444\neeee-5555    ffff-6666";
		expect(parseRecoveryCodes(text).codes).toEqual([
			"aaaa-1111",
			"bbbb-2222",
			"cccc-3333",
			"dddd-4444",
			"eeee-5555",
			"ffff-6666",
		]);
	});

	it("a repeat", () => {
		expect(parseRecoveryCodes("x1y2z3\nx1y2z3\nq9w8e7")).toEqual({
			codes: ["x1y2z3", "q9w8e7"],
			skipped: [],
		});
	});

	it("text with nothing that reads as a code", () => {
		expect(parseRecoveryCodes("I lost my codes, please help")).toEqual({
			codes: [],
			skipped: ["I lost my codes", "please help"],
		});
	});

	// A code whose look no other code shares reads as not a code; it is named, never dropped unseen.
	it("one code longer than the rest", () => {
		expect(parseRecoveryCodes("abcd-1234\nefgh-5678\nijkl-9012\nmnop-34567")).toEqual({
			codes: ["abcd-1234", "efgh-5678", "ijkl-9012"],
			skipped: ["mnop-34567"],
		});
	});
});

describe("codes", () => {
	it("reads the stored lines, skipping blanks", () => {
		expect(codesOf(codes("a1\n\n b2 \nc3"))).toEqual(["a1", "b2", "c3"]);
	});

	it("gives the first code not marked used", () => {
		expect(nextUnusedCode(codes("a1\nb2\nc3", ["a1"]))).toBe("b2");
		expect(nextUnusedCode(codes("a1\nb2", ["a1", "b2"]))).toBeUndefined();
	});

	it("marks and unmarks a code, keeping marks in the codes' order", () => {
		const fields = [{ key: "Note", value: "x" }, codes("a1\nb2\nc3", ["c3"])];
		const marked = setCodeUsed(fields, 1, "a1", true);
		expect(marked[1]?.used).toEqual(["a1", "c3"]);
		expect(marked[0]).toBe(fields[0]);
		const unmarked = setCodeUsed(marked, 1, "c3", false);
		expect(unmarked[1]?.used).toEqual(["a1"]);
		expect(setCodeUsed(unmarked, 1, "a1", false)[1]).not.toHaveProperty("used");
	});
});

describe("fieldKind", () => {
	it("names each type", () => {
		expect(fieldKind({ key: "a", value: "" })).toBe("text");
		expect(fieldKind({ key: "a", value: "", hidden: true })).toBe("password");
		expect(fieldKind({ key: "a", value: "", type: "link" })).toBe("link");
		expect(fieldKind(codes(""))).toBe("codes");
		expect(fieldKind({ key: "a", value: "", type: "login-id" })).toBe("login-id");
	});

	it("reads a type a newer build made as text or password", () => {
		expect(fieldKind({ key: "a", value: "", type: "later" })).toBe("text");
		expect(fieldKind({ key: "a", value: "", type: "later", hidden: true })).toBe("password");
	});
});

describe("Login ID", () => {
	const login = (customFields?: CustomField[]) => ({ username: "albert", customFields });

	it("fills the Login ID in place of the username", () => {
		const fields = [
			{ key: "Account", value: "4471" },
			{ key: "Private mail", value: "a@example.org", type: "login-id" },
		];
		expect(loginIdOf(fields)).toBe("a@example.org");
		expect(fillUsername(login(fields))).toBe("a@example.org");
	});

	it("fills the username without one, or with an empty one", () => {
		expect(fillUsername(login())).toBe("albert");
		expect(fillUsername(login([{ key: "x", value: "", type: "login-id" }]))).toBe("albert");
	});
});

describe("combineUsedMarks", () => {
	it("marks every code either side marked", () => {
		const a = [{ key: "Note", value: "x" }, codes("a1\nb2\nc3", ["a1"])];
		const b = [{ key: "Note", value: "x" }, codes("a1\nb2\nc3", ["c3"])];
		expect(combineUsedMarks(a, b)).toEqual([a[0], codes("a1\nb2\nc3", ["a1", "c3"])]);
		expect(combineUsedMarks(b, a)).toEqual(combineUsedMarks(a, b));
	});

	it("doesn't combine any other difference", () => {
		const a = [codes("a1\nb2", ["a1"])];
		expect(combineUsedMarks(a, [codes("a1\nb2\nc3", ["b2"])])).toBeNull();
		expect(combineUsedMarks(a, [{ ...codes("a1\nb2", ["b2"]), key: "Codes" }])).toBeNull();
		expect(combineUsedMarks(a, [codes("a1\nb2", ["b2"]), { key: "x", value: "y" }])).toBeNull();
		expect(combineUsedMarks(a, undefined)).toBeNull();
		expect(
			combineUsedMarks([{ key: "Note", value: "x" }], [{ key: "Note", value: "y" }]),
		).toBeNull();
	});
});
