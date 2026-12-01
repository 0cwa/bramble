// What a device the roster doesn't hold can make this one keep, from the roster it sends when heard
// out (docs/p2p-sync-revocation-hardening.md, "A device the roster doesn't hold").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalRosterEntry, encodeRoster, type RosterEntry } from "..";
import { type AdmissionRecord, admittedDevice, canonicalAdmit } from "../admission";
import { admissionStore, mergeWaiting, type WaitingDevice } from "../admission-store";
import type { RosterPayload } from "../roster";
import { judgeIntroduction, judgeRosterEnvelope, type RosterVerifyWasm } from "./roster-judge";

const DEC_1 = Date.UTC(2026, 11, 1);
/** A stand-in for Ed25519: a signature is the key and the message it signs. */
const sign = (key: string, message: string) => `${key}|${message}`;
const wasm: RosterVerifyWasm = {
	roster_verify: (key: string, message: string, sig: string) => sig === sign(key, message),
};
const signed = (unsigned: RosterEntry): RosterEntry => ({
	...unsigned,
	sig: sign(unsigned.sigKey ?? "", canonicalRosterEntry(unsigned)),
});
const entry = (id: string, publicKey: string, extra: Partial<RosterEntry> = {}): RosterEntry =>
	signed({
		id,
		publicKey,
		label: id.slice(0, 16),
		addedAt: DEC_1 - 86_400_000,
		hlc: { wall: DEC_1 - 86_400_000, counter: 0, node: id.slice(0, 16) },
		sigKey: `sig-${publicKey}`,
		...extra,
	});
const admit = (key: string, ...entries: RosterEntry[]): AdmissionRecord => {
	const devices = entries.map(admittedDevice);
	return { kind: "admit", key, devices, sig: sign(key, canonicalAdmit(devices)) };
};
const laptop = entry("laptop", "LAPTOP01");
const keyed = { slotId: "slot", key: "K", previous: [] };

/** Hear `phone` introduce itself with `records`, on a laptop that knows only itself. */
function hear(phone: RosterEntry, records: AdmissionRecord[] = [admit("K", phone)]) {
	return judgeIntroduction(
		{
			roster: { devices: [laptop], revoked: [], records: [admit("K", laptop)] },
			wasm,
			fetchAdmission: async () => keyed,
		},
		JSON.stringify({ devices: [phone, laptop], revoked: [], records }),
		phone.publicKey,
		DEC_1,
	);
}

describe("what one hearing can make this device store", () => {
	it("an introduced entry's size is bounded", async () => {
		const huge = entry("x".repeat(2 * 1024 * 1024), "PHONE001");
		const heard = await judgeIntroduction(
			{
				roster: { devices: [laptop], revoked: [] },
				wasm,
				fetchAdmission: async () => keyed,
			},
			encodeRoster({ devices: [huge, laptop], revoked: [] }),
			huge.publicKey,
			DEC_1,
		);
		// Kept: a 2 MiB id, self-signed, from anyone holding the group key.
		const stored = JSON.stringify(mergeWaiting([], heard ? [heard] : [], DEC_1));
		expect(stored.length).toBeLessThan(64 * 1024);
	});

	it("keeps a device as every build writes it", async () => {
		const phone = entry("8c1e8a66-b84c-44ee-b48e-35246e3d533e", "PHONE001", {
			label: "Android device",
		});
		const heard = await hear(phone);
		expect(heard?.entry).toEqual(phone);
		expect(heard?.records).toEqual([admit("K", phone)]);
		expect(heard?.introduced).toBe(true);
	});

	it("refuses an id or stamp that isn't a device id", async () => {
		for (const id of ["has space", "ünïcode", "x".repeat(65), "line\nbreak"]) {
			expect(await hear(entry(id, "PHONE001", { hlc: { wall: 1, counter: 0, node: "n" } }))).toBe(
				null,
			);
		}
		const odd = entry("phone", "PHONE001", { hlc: { wall: 1, counter: 0, node: "a b" } });
		expect(await hear(odd)).toBeNull();
	});

	it("refuses a name longer than any device gives itself", async () => {
		expect(await hear(entry("phone", "PHONE001", { label: "x".repeat(65) }))).toBeNull();
		expect(await hear(entry("phone", "PHONE001", { label: "x".repeat(64) }))).not.toBeNull();
	});

	it("refuses keys and signatures that aren't shaped like them", async () => {
		expect(await hear(entry("phone", "PHONE001", { sigKey: "not a key" }))).toBeNull();
		expect(await hear(entry("phone", "PHONE001", { sigKey: "k".repeat(65) }))).toBeNull();
		expect(await hear(entry("phone", "PHONE001", { admissionKey: "x".repeat(65) }))).toBeNull();
		const longSig = { ...entry("phone", "PHONE001"), sig: "s".repeat(513) };
		expect(await hear(longSig)).toBeNull();
	});

	it("refuses an added date no Date can hold", async () => {
		expect(await hear(entry("phone", "PHONE001", { addedAt: 9e15 }))).toBeNull();
	});

	it("drops the legacy admission it carries, which nothing signed", async () => {
		const phone = entry("phone", "PHONE001");
		const heard = await hear({ ...phone, admission: { by: "laptop", sig: "made-up" } });
		expect(heard?.entry).toEqual(phone);
	});

	it("refuses a device no record names: it could never be let in", async () => {
		expect(await hear(entry("phone", "PHONE001"), [])).toBeNull();
		const other = entry("tablet", "TABLET01");
		expect(await hear(entry("phone", "PHONE001"), [admit("K", other)])).toBeNull();
	});

	it("keeps four records at most, small ones first, and none naming dozens of devices", async () => {
		const phone = entry("phone", "PHONE001");
		const crowd = Array.from({ length: 40 }, (_, n) => entry(`d${n}`, `DEVICE${n}`));
		const records = [
			admit("K", phone, ...crowd),
			...["K", "J1", "J2", "J3", "J4"].map((key) => admit(key, phone)),
		];
		const heard = await hear(phone, records);
		expect(heard?.records).toHaveLength(4);
		expect(heard?.records.every((r) => r.kind === "admit" && r.devices.length === 1)).toBe(true);
		expect(JSON.stringify(heard).length).toBeLessThan(16 * 1024);
	});
});

describe("a device's own records", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(DEC_1);
	});
	afterEach(() => vi.useRealTimers());

	it("never let it in without the user's tap, even once a member's roster named it", async () => {
		// The re-review's case: desktop 0.23.0 relays a roster naming X with no record (it strips
		// them), then X introduces itself with a record under the master password's key.
		const values = new Map<string, unknown>([
			["sync.group", { groupKey: "g", roster: { devices: [laptop], revoked: [] } }],
			["sync.admission", keyed],
		]);
		const store = admissionStore(
			{
				getMeta: async <T>(k: string) => structuredClone(values.get(k)) as T,
				setMeta: async (k: string, v: unknown) => {
					values.set(k, structuredClone(v));
				},
			},
			(k) => k,
		);
		const roster = () => (values.get("sync.group") as { roster: RosterPayload }).roster;
		const X = entry("xat", "XATTACK1");
		await store.addWaiting([{ entry: X, records: [], at: DEC_1 }]);
		const heard = (await judgeIntroduction(
			{ roster: roster(), wasm, fetchAdmission: async () => keyed },
			encodeRoster({ devices: [X], revoked: [], records: [admit("K", X)] }),
			X.publicKey,
		)) as WaitingDevice;
		expect(heard.introduced).toBe(true);
		expect((await store.addWaiting([heard])).kept).toEqual([X.id]);
		expect(roster().devices.map((d) => d.id)).toEqual(["laptop"]);
		const [w] = await store.waiting();
		expect(w?.introduced).toBe(true);
		expect(w?.records).toEqual([admit("K", X)]);
	});
});

describe("a member's roster", () => {
	const local = { devices: [laptop], revoked: [], records: [admit("K", laptop)] };
	const judge = (remote: RosterPayload) =>
		judgeRosterEnvelope(
			{ roster: local, wasm, fetchAdmission: async () => keyed },
			JSON.stringify(remote),
			local,
			{ signatures: true, admission: true },
		);
	const removals = (n: number, from = 0) =>
		Array.from({ length: n }, (_, i) => ({
			id: `gone${from + i}`,
			hlc: { wall: DEC_1 - 1000, counter: 0, node: "laptop" },
		}));

	it("is merged up to far more devices, removals and records than any group has", async () => {
		const devices = Array.from({ length: 255 }, (_, i) => entry(`d${i}`, `DEVICE${i}`));
		const roster = await judge({
			devices: [laptop, ...devices],
			revoked: removals(4096),
			records: [admit("K", laptop), ...devices.map((d) => admit("K", d))],
		});
		expect(roster).not.toBeNull();
	});

	it("is refused whole past those caps, so ours stays as it was", async () => {
		const devices = Array.from({ length: 256 }, (_, i) => entry(`d${i}`, `DEVICE${i}`));
		expect(await judge({ devices: [laptop, ...devices], revoked: [] })).toBeNull();
		expect(await judge({ devices: [laptop], revoked: removals(4097) })).toBeNull();
		const keys = Array.from({ length: 4097 }, (_, i) => `KEY${i}`);
		expect(await judge({ devices: [laptop], revoked: [], revokedKeys: keys })).toBeNull();
		const records = Array.from({ length: 1025 }, (_, i) => admit(`J${i}`, laptop));
		expect(await judge({ devices: [laptop], revoked: [], records })).toBeNull();
	});

	it("is refused when it would take ours past them", async () => {
		const held = { ...local, revoked: removals(4000) };
		const judged = await judgeRosterEnvelope(
			{ roster: held, wasm, fetchAdmission: async () => keyed },
			JSON.stringify({ devices: [laptop], revoked: removals(100, 4000) }),
			held,
			{ signatures: true, admission: true },
		);
		expect(judged).toBeNull();
	});
});
