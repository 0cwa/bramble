import { describe, expect, it } from "vitest";
import { parsePakeAnswer, parsePakeConfirm } from "./enroll-pake";

describe("pairing exchange frames", () => {
	const answer = { kind: "bramble/enroll/pake", message: "Y", confirm: "T" };
	const confirm = { kind: "bramble/enroll/confirm", confirm: "T" };

	it("reads each frame as itself and nothing else", () => {
		expect(parsePakeAnswer(JSON.stringify(answer))).toEqual(answer);
		expect(parsePakeConfirm(JSON.stringify(confirm))).toEqual(confirm);
		expect(parsePakeAnswer(JSON.stringify(confirm))).toBeNull();
		expect(parsePakeConfirm(JSON.stringify(answer))).toBeNull();
	});

	it("refuses a wrong kind, a missing confirmation, and what isn't JSON", () => {
		expect(parsePakeAnswer(JSON.stringify({ ...answer, kind: "x" }))).toBeNull();
		expect(parsePakeAnswer(JSON.stringify({ ...answer, confirm: "" }))).toBeNull();
		expect(parsePakeConfirm(JSON.stringify({ kind: confirm.kind }))).toBeNull();
		expect(parsePakeAnswer("bramble/enroll/rejected")).toBeNull();
	});
});
