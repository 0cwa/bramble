import { describe, expect, it } from "vitest";
import { admissionStore, mergeWaiting, type WaitingDevice } from "./admission-store";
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
