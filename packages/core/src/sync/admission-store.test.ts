import { describe, expect, it } from "vitest";
import {
	admissionStore,
	cardDevice,
	liveWaiting,
	mergeWaiting,
	type WaitingDevice,
	waitingReason,
	waitingSigKeys,
} from "./admission-store";
import type { RosterEntry } from "./roster";

const entry = (id: string): RosterEntry => ({
	id,
	publicKey: `pk-${id}`,
	label: id,
	addedAt: 1,
	hlc: { wall: 1, counter: 0, node: id },
});
const waiting = (id: string, at: number): WaitingDevice => ({ entry: entry(id), records: [], at });

function meta() {
	const values = new Map<string, unknown>();
	return {
		values,
		getMeta: async <T>(key: string) => values.get(key) as T | undefined,
		setMeta: async <T>(key: string, value: T) => {
			values.set(key, value);
		},
		removeMeta: async (key: string) => {
			values.delete(key);
		},
	};
}

describe("the waiting list", () => {
	it("holds eight devices and keeps the newest", () => {
		const list = Array.from({ length: 10 }, (_, i) => waiting(`d${i}`, i));
		expect(mergeWaiting([], list).map((w) => w.entry.id)).toEqual([
			"d2",
			"d3",
			"d4",
			"d5",
			"d6",
			"d7",
			"d8",
			"d9",
		]);
	});

	it("keeps one per device, the newest", () => {
		const merged = mergeWaiting([waiting("phone", 1)], [waiting("phone", 5)]);
		expect(merged).toEqual([waiting("phone", 5)]);
	});

	it("is stored per vault, and a broken stored value reads as empty", async () => {
		const m = meta();
		const store = admissionStore(m, (k) => `${k}:v1`);
		await store.addWaiting([waiting("phone", 1)]);
		expect(await store.waiting()).toEqual([waiting("phone", 1)]);
		expect(m.values.has("sync.waiting:v1")).toBe(true);
		m.values.set("sync.waiting:v1", "junk");
		expect(await store.waiting()).toEqual([]);
		expect(await store.state()).toBeNull();
	});
});

describe("what still waits", () => {
	const roster = (devices: RosterEntry[], revoked: string[] = []) => ({
		devices,
		revoked: revoked.map((id) => ({ id, hlc: { wall: 1, counter: 0, node: id } })),
	});

	it("a device the roster now holds, or removed, is no longer waiting", () => {
		const list = [waiting("in", 1), waiting("gone", 2), waiting("still", 3)];
		expect(liveWaiting(list, roster([entry("in")], ["gone"])).map((w) => w.entry.id)).toEqual([
			"still",
		]);
	});

	it("only canonical signing keys are listed with the mailbox", () => {
		const good = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
		const list = [
			{ ...waiting("a", 1), entry: { ...entry("a"), sigKey: good } },
			{ ...waiting("b", 2), entry: { ...entry("b"), sigKey: "not-a-key" } },
			waiting("c", 3),
		];
		expect(waitingSigKeys(list)).toEqual([good]);
	});

	it("the card names a waiting device only while this device has no key", () => {
		const list = [waiting("phone", 1)];
		expect(cardDevice(list, roster([]), null)?.entry.id).toBe("phone");
		expect(cardDevice(list, roster([]), { slotId: "s", key: "K", previous: [] })).toBeNull();
		expect(cardDevice(list, roster([entry("phone")]), null)).toBeNull();
	});

	it("a device its records already admit isn't said to have none", () => {
		const record = {
			kind: "admit" as const,
			key: "K",
			devices: [{ id: "phone", publicKey: "pk-phone", addedAt: 1 }],
			sig: "s",
		};
		expect(waitingReason({ ...waiting("phone", 1), records: [record] }, "K", [])).toBe("ready");
	});
});
