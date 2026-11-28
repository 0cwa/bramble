import { describe, expect, it, vi } from "vitest";
import { type AdmissionRecord, canonicalAdmit, canonicalLink } from "../admission";
import type { RosterEntry } from "../roster";
import { introduce, joinerJudge, joinerRoster, parseIntroduction } from "./enroll-judge";

const joiner: RosterEntry = {
	id: "phone",
	publicKey: "pk-phone",
	label: "Phone",
	addedAt: 3,
	hlc: { wall: 3, counter: 0, node: "phone" },
	sigKey: "sk-phone",
};
const devices = [{ id: "phone", publicKey: "pk-phone", sigKey: "sk-phone", addedAt: 3 }];
// A signature is `<key>|<message>`.
const record = (key: string, named = devices): AdmissionRecord => ({
	kind: "admit",
	key,
	devices: named,
	sig: `${key}|${canonicalAdmit(named)}`,
});
const crypto = {
	verify: async (key: string, message: string, sig: string) => sig === `${key}|${message}`,
	sign: vi.fn(async (message: string) => `K|${message}`),
};
const judge = (required = false, records: AdmissionRecord[] = []) =>
	joinerJudge(crypto, { ownKey: "K", records, required });

describe("judging a joiner", () => {
	it("a record under this device's key that names the joiner is accepted", async () => {
		expect(await judge()(joiner, record("K"))).toEqual({ record: record("K") });
	});

	it("a record under a key a link leads to is accepted", async () => {
		const link: AdmissionRecord = {
			kind: "link",
			from: "K",
			to: "K2",
			sig: `K|${canonicalLink("K", "K2")}`,
		};
		expect(await judge(false, [link])(joiner, record("K2"))).toEqual({ record: record("K2") });
	});

	it("a record under another key is a password that doesn't match", async () => {
		expect(await judge()(joiner, record("OTHER"))).toEqual({ refused: "password" });
	});

	it("a record naming another device is refused", async () => {
		const other = [{ ...devices[0], id: "tablet" } as (typeof devices)[number]];
		expect(await judge()(joiner, record("K", other))).toEqual({ refused: "password" });
	});

	it("a record with a bad signature is refused", async () => {
		expect(await judge()(joiner, { ...record("K"), sig: "forged" })).toEqual({
			refused: "password",
		});
	});

	it("before the flip, a joiner without a record is admitted with a record the inviter signs", async () => {
		expect(await judge()(joiner, undefined)).toEqual({ record: record("K") });
	});

	it("after the flip, a joiner without a record is refused as out of date", async () => {
		expect(await judge(true)(joiner, undefined)).toEqual({ refused: "outdated" });
	});
});

describe("a joiner's introduction", () => {
	it("carries its record, and parses with or without one", () => {
		expect(parseIntroduction(introduce(joiner, record("K")))).toEqual({
			entry: joiner,
			record: record("K"),
		});
		expect(parseIntroduction(introduce(joiner))).toEqual({ entry: joiner });
		expect(parseIntroduction(introduce(joiner, undefined, "Y"))).toEqual({
			entry: joiner,
			pake: "Y",
		});
		expect(parseIntroduction(JSON.stringify({ ...joiner, pake: "" }))).toEqual({ entry: joiner });
		expect(parseIntroduction("not json")).toBeNull();
	});
});

describe("what an enrolled joiner adds to the inviter's roster", () => {
	it("keeps only an admit record that names the joiner", () => {
		const other = record("K", [
			{ id: "someone-else", publicKey: "pk-else", sigKey: "sk-else", addedAt: 0 },
		]);
		const link: AdmissionRecord = { kind: "link", from: "K", to: "K2", sig: "s" };
		expect(joinerRoster(introduce(joiner, record("K")))?.records).toEqual([record("K")]);
		expect(joinerRoster(introduce(joiner, other))?.records).toBeUndefined();
		expect(joinerRoster(introduce(joiner, link))?.records).toBeUndefined();
		expect(joinerRoster(introduce(joiner, other))?.devices).toEqual([joiner]);
	});
});
