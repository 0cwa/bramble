import { describe, expect, it } from "vitest";
import {
	admissionStore,
	admitWaiting,
	cardDevice,
	liveWaiting,
	mergeWaiting,
	type WaitingDevice,
	waitingName,
	waitingReason,
	waitingSigKeys,
} from "./admission-store";
import { activeDevices, type RosterEntry, type RosterPayload } from "./roster";

const entry = (id: string): RosterEntry => ({
	id,
	publicKey: `pk-${id}`,
	label: id,
	addedAt: 1,
	hlc: { wall: 1, counter: 0, node: id },
});
// Timestamps relative to now: a waiting device is forgotten after thirty days.
const T0 = Date.now();
const waiting = (id: string, at: number): WaitingDevice => ({
	entry: entry(id),
	records: [],
	at: T0 + at,
});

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
	it("holds eight devices, the ones it saw first", () => {
		const list = Array.from({ length: 10 }, (_, i) => waiting(`d${i}`, i));
		expect(mergeWaiting([], list, T0 + 10).map((w) => w.entry.id)).toEqual([
			"d0",
			"d1",
			"d2",
			"d3",
			"d4",
			"d5",
			"d6",
			"d7",
		]);
	});

	it("newcomers can't push a device already waiting out", () => {
		const flood = Array.from({ length: 8 }, (_, i) => waiting(`junk${i}`, 2 + i));
		const merged = mergeWaiting([waiting("real", 1)], flood, T0 + 20);
		expect(merged.map((w) => w.entry.id)).toContain("real");
		expect(merged).toHaveLength(8);
	});

	it("keeps one per device: where it was first seen, with what it sent last", () => {
		const later = {
			...waiting("phone", 5),
			entry: { ...entry("phone"), label: "Phone (renamed)" },
		};
		expect(mergeWaiting([waiting("phone", 1)], [later], T0 + 6)).toEqual([
			{ ...later, at: T0 + 1 },
		]);
	});

	it("drops a device that has waited thirty days", () => {
		const DAY = 86_400_000;
		expect(mergeWaiting([waiting("old", 0)], [], T0 + 31 * DAY)).toEqual([]);
		expect(mergeWaiting([waiting("old", 0)], [], T0 + 29 * DAY)).toHaveLength(1);
		const none = { devices: [], revoked: [] };
		expect(liveWaiting([waiting("old", 0)], none, T0 + 31 * DAY)).toEqual([]);
	});

	it("shows a waiting device's name without hidden characters, and not too long", () => {
		expect(waitingName("Phone\u202e enohp ruoY\u200b")).toBe("Phone enohp ruoY");
		expect(waitingName("  Two   spaces\n")).toBe("Two spaces");
		const long = waitingName("x".repeat(80));
		expect(long.length).toBeLessThanOrEqual(32);
		expect(long.endsWith("…")).toBe(true);
	});

	it("drops a waiting device far past what any build writes, and keeps the rest", async () => {
		const m = meta();
		const store = admissionStore(m, (k) => `${k}:v1`);
		const huge = { ...waiting("x".repeat(2 * 1024 * 1024), 1) };
		m.values.set("sync.waiting:v1", [huge, waiting("phone", 2)]);
		expect((await store.waiting()).map((w) => w.entry.id)).toEqual(["phone"]);
	});

	it("is stored per vault, and a broken stored value reads as empty", async () => {
		const m = meta();
		m.values.set("sync.group:v1", { groupKey: "g", roster: { devices: [], revoked: [] } });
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

describe("a device that introduced itself", () => {
	const KEYED = { slotId: "s", key: "K", previous: [] };
	const recordFor = (e: RosterEntry, key = "K") => ({
		kind: "admit" as const,
		key,
		devices: [{ id: e.id, publicKey: e.publicKey, addedAt: e.addedAt }],
		sig: "s",
	});
	const introduced = (id: string, at: number, key: string | null = "K"): WaitingDevice => ({
		...waiting(id, at),
		records: key === null ? [] : [recordFor(entry(id), key)],
		introduced: true,
	});
	const empty = { devices: [], revoked: [] };

	it("never overrides what a member's roster said about that device", () => {
		const fromMember = waiting("phone", 1);
		const impostor = { ...introduced("phone", 2), entry: { ...entry("phone"), publicKey: "pk-x" } };
		expect(mergeWaiting([fromMember], [impostor], T0 + 3)).toEqual([fromMember]);
		const relabelled = { ...introduced("phone", 2), entry: { ...entry("phone"), label: "Mine!" } };
		expect(mergeWaiting([fromMember], [relabelled], T0 + 3)).toEqual([
			{ ...fromMember, records: relabelled.records },
		]);
	});

	it("lends the member's entry its records when both name one device", () => {
		const fromMember = waiting("phone", 1);
		expect(mergeWaiting([fromMember], [introduced("phone", 2)], T0 + 3)).toEqual([
			{ ...fromMember, records: [recordFor(entry("phone"))] },
		]);
		const recorded = { ...fromMember, records: [recordFor(entry("phone"), "J")] };
		expect(mergeWaiting([recorded], [introduced("phone", 2)], T0 + 3)).toEqual([
			{ ...recorded, records: [recordFor(entry("phone"), "J"), recordFor(entry("phone"))] },
		]);
	});

	it("nor another claim to the same id under another key", () => {
		const first = introduced("phone", 1);
		const second = { ...introduced("phone", 2), entry: { ...entry("phone"), publicKey: "pk-x" } };
		expect(mergeWaiting([first], [second], T0 + 3)).toEqual([first]);
	});

	it("stops being only its own word once a member's roster names it", () => {
		const merged = mergeWaiting([introduced("phone", 1)], [waiting("phone", 2)], T0 + 3);
		expect(merged).toHaveLength(1);
		expect(merged[0]?.introduced).toBeUndefined();
		expect(merged[0]?.records).toEqual([recordFor(entry("phone"))]);
	});

	it("can't crowd out a device a member named", () => {
		const flood = Array.from({ length: 8 }, (_, i) => introduced(`junk${i}`, i));
		const merged = mergeWaiting(flood, [waiting("real", 20)], T0 + 30);
		expect(merged).toHaveLength(8);
		expect(merged.map((w) => w.entry.id)).toContain("real");
	});

	it("isn't listed with the mailbox: only a member's roster can do that", () => {
		const good = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
		const list = [{ ...introduced("a", 1), entry: { ...entry("a"), sigKey: good } }];
		expect(waitingSigKeys(list)).toEqual([]);
	});

	it("gets the card on a device with a key once a record it trusts names it", () => {
		const list = [waiting("member-named", 1), introduced("other-password", 2, "J")];
		expect(cardDevice(list, empty, KEYED)).toBeNull();
		const ready = introduced("phone", 3);
		expect(cardDevice([...list, ready], empty, KEYED)?.entry.id).toBe("phone");
		expect(cardDevice([ready, waiting("newer", 9)], empty, null)?.entry.id).toBe("newer");
	});

	it("comes in only when chosen, while a member-named device a record admits comes in anyway", () => {
		const list = [{ ...waiting("tablet", 1), records: [recordFor(entry("tablet"))] }];
		const own = introduced("phone", 2);
		const auto = admitWaiting(empty, [...list, own], KEYED);
		expect(auto.letIn.map((w) => w.entry.id)).toEqual(["tablet"]);
		expect(auto.waiting).toEqual([own]);
		expect(auto.roster.devices.map((d) => d.id)).toEqual(["tablet"]);

		const chosen = admitWaiting(auto.roster, auto.waiting, KEYED, new Set(["phone"]));
		expect(chosen.letIn.map((w) => w.entry.id)).toEqual(["phone"]);
		expect(chosen.waiting).toEqual([]);
		expect(chosen.roster.devices.map((d) => d.id).sort()).toEqual(["phone", "tablet"]);
		expect(chosen.roster.records).toEqual([recordFor(entry("phone")), recordFor(entry("tablet"))]);
	});

	it("isn't let in, even when chosen, without a record this device trusts", () => {
		const other = introduced("phone", 1, "J");
		const out = admitWaiting(empty, [other], KEYED, new Set(["phone"]));
		expect(out.letIn).toEqual([]);
		expect(out.waiting).toEqual([other]);
	});
});

describe("a key the group removed", () => {
	const KEYED = { slotId: "s", key: "K", previous: [] };
	const laptop = entry("laptop");
	const phone = entry("phone");
	const recordFor = (e: RosterEntry) => ({
		kind: "admit" as const,
		key: "K",
		devices: [{ id: e.id, publicKey: e.publicKey, addedAt: e.addedAt }],
		sig: "s",
	});
	// The hearing kept it: its key wasn't removed then.
	const heard: WaitingDevice = {
		entry: phone,
		records: [recordFor(phone)],
		at: T0,
		introduced: true,
	};
	// Then another device removed that key (the user removed the same device there).
	const removedThere = {
		devices: [laptop],
		revoked: [],
		revokedKeys: [phone.publicKey],
		records: [recordFor(laptop)],
	};

	it("isn't let back in by the tap", () => {
		// The doc: "Only a member's roster brings a removed key back."
		const out = admitWaiting(removedThere, [heard], KEYED, new Set(["phone"]));
		expect(activeDevices(out.roster).map((d) => d.id)).not.toContain("phone");
		expect(out.letIn).toEqual([]);
	});

	it("isn't offered any more: no row, and no card", () => {
		expect(liveWaiting([heard], removedThere, T0)).toEqual([]);
		expect(cardDevice([heard], removedThere, KEYED)).toBeNull();
		expect(cardDevice([heard], removedThere, null)).toBeNull();
	});

	it("nor is one whose key a member now holds, under another id", () => {
		const roster = { devices: [laptop, { ...phone, id: "phone-2" }], revoked: [] };
		expect(liveWaiting([heard], roster, T0)).toEqual([]);
		expect(admitWaiting(roster, [heard], KEYED, new Set(["phone"])).letIn).toEqual([]);
		const bySigKey = { devices: [laptop, { ...entry("tablet"), sigKey: "sk" }], revoked: [] };
		const signedHeard = { ...heard, entry: { ...phone, sigKey: "sk" } };
		expect(liveWaiting([signedHeard], bySigKey, T0)).toEqual([]);
	});

	it("still comes back when a member's roster named it, as a re-added device does", () => {
		// The desktop app paired again on its old key: a record names it, and a member brought it.
		const named = { ...heard, introduced: undefined };
		const out = admitWaiting(removedThere, [named], KEYED);
		expect(out.letIn.map((w) => w.entry.id)).toEqual(["phone"]);
		expect(activeDevices(out.roster).map((d) => d.id)).toContain("phone");
	});
});

describe("who comes in", () => {
	const KEYED = { slotId: "s", key: "K", previous: [] };

	it("is only who the roster then holds: a stamp from the future keeps it out, and says so", () => {
		const later = Date.now() + 86_400_000;
		const phone = { ...entry("phone"), hlc: { wall: later, counter: 0, node: "phone" } };
		const record = {
			kind: "admit" as const,
			key: "K",
			devices: [{ id: "phone", publicKey: phone.publicKey, addedAt: phone.addedAt }],
			sig: "s",
		};
		const w: WaitingDevice = { entry: phone, records: [record], at: T0, introduced: true };
		const out = admitWaiting({ devices: [], revoked: [] }, [w], KEYED, new Set(["phone"]));
		expect(activeDevices(out.roster)).toEqual([]);
		expect(out.letIn).toEqual([]);
		expect(out.waiting).toEqual([w]);
	});
});

describe("the heal doesn't depend on which device spoke first", () => {
	// The 2026-12-01 report: the Windows desktop (0.23.0, a build whose roster has no `records`)
	// comes back and names the Android to the Firefox; the Android introduces itself too.
	const K = "K";
	const keyed = { slotId: "s", key: K, previous: [] };
	const firefox = entry("ywk");
	const android = entry("i2u");
	const admitBy = (e: RosterEntry) => ({
		kind: "admit" as const,
		key: K,
		devices: [{ id: e.id, publicKey: e.publicKey, addedAt: e.addedAt }],
		sig: "s",
	});
	const roster = { devices: [firefox, entry("ls9")], revoked: [], records: [admitBy(firefox)] };
	// judgeRosterEnvelope on the Windows roster: Android is new, and no record came with it.
	const named: WaitingDevice = { entry: android, records: [], at: T0 };
	// judgeIntroduction on the Android's own roster: its own record, under the group's key.
	const itself: WaitingDevice = {
		...named,
		records: [admitBy(android)],
		at: T0 + 1,
		introduced: true,
	};
	const comesIn = (list: WaitingDevice[]) =>
		admitWaiting(roster, list, keyed).letIn.map((w) => w.entry.id);

	it("introduction first, then the member's roster: Android comes in", () => {
		expect(comesIn(mergeWaiting([itself], [named], T0 + 2))).toEqual([android.id]);
	});

	it("introduction first, then the member's roster: the user still has a way to let it in", () => {
		// Before the next password entry (letInWaiting runs only in ensureGroupAdmission).
		const list = mergeWaiting([itself], [named], T0 + 2);
		const w = list[0] as WaitingDevice;
		const settingsOffersLetIn =
			w.introduced === true && waitingReason(w, K, roster.records ?? []) === "ready";
		// The card, on a device with a key, names only introduced devices.
		const cardOffersLetIn = cardDevice(list, roster, keyed) !== null;
		expect(settingsOffersLetIn || cardOffersLetIn).toBe(true);
	});

	it("the member's roster first, then the introduction: Android comes in too", () => {
		const list = mergeWaiting([named], [itself], T0 + 2);
		expect(waitingReason(list[0] as WaitingDevice, K, roster.records ?? [])).not.toBe("no_record");
		expect(comesIn(list)).toEqual([android.id]);
	});
});

describe("where waiting devices are kept", () => {
	const KEYED = { slotId: "s", key: "K", previous: [] };
	const recordFor = (e: RosterEntry, key = "K") => ({
		kind: "admit" as const,
		key,
		devices: [{ id: e.id, publicKey: e.publicKey, addedAt: e.addedAt }],
		sig: "s",
	});
	const introduced = (id: string, at: number, key = "K"): WaitingDevice => ({
		...waiting(id, at),
		records: [recordFor(entry(id), key)],
		introduced: true,
	});
	/** A vault in a group whose roster holds `devices`, with this device's key when `keyed`. */
	function inGroup(devices: RosterEntry[] = [entry("laptop")], keyed = false) {
		const m = meta();
		m.values.set("sync.group:v1", { groupKey: "g", roster: { devices, revoked: [] } });
		if (keyed) m.values.set("sync.admission:v1", KEYED);
		return { m, store: admissionStore(m, (k) => `${k}:v1`) };
	}
	const roster = (m: ReturnType<typeof meta>) =>
		(m.values.get("sync.group:v1") as { roster: RosterPayload }).roster;

	it("keeps a device that only introduced itself where older versions never read", async () => {
		const { m, store } = inGroup();
		expect(await store.addWaiting([introduced("phone", 1), waiting("tablet", 2)])).toEqual({
			kept: ["phone", "tablet"],
			full: [],
		});
		// An older version reads sync.waiting, drops what it doesn't know, lets in at the next
		// password every device a trusted record names and lists them all with the mailbox.
		expect((m.values.get("sync.waiting:v1") as WaitingDevice[]).map((w) => w.entry.id)).toEqual([
			"tablet",
		]);
		expect((await store.waiting()).map((w) => [w.entry.id, w.introduced])).toEqual([
			["phone", true],
			["tablet", undefined],
		]);
	});

	it("moves one an earlier build kept on the waiting list there too", async () => {
		const { m, store } = inGroup();
		m.values.set("sync.waiting:v1", [introduced("phone", 1)]);
		expect((await store.waiting()).map((w) => w.entry.id)).toEqual(["phone"]);
		await store.addWaiting([waiting("tablet", 2)]);
		expect((m.values.get("sync.waiting:v1") as WaitingDevice[]).map((w) => w.entry.id)).toEqual([
			"tablet",
		]);
		expect((await store.waiting()).map((w) => w.entry.id)).toEqual(["phone", "tablet"]);
	});

	it("keeps nothing for a vault no longer in a group", async () => {
		const m = meta();
		const store = admissionStore(m, (k) => `${k}:v1`);
		expect(await store.addWaiting([introduced("phone", 1)])).toEqual({ kept: [], full: [] });
		expect(m.values.has("sync.introduced:v1")).toBe(false);
	});

	it("makes room by forgetting devices the roster now holds, and says what it couldn't keep", async () => {
		const old = Array.from({ length: 8 }, (_, n) => entry(`old${n}`));
		const { store } = inGroup([entry("laptop"), ...old]);
		await store.setWaiting(old.map((e, n) => ({ ...introduced(e.id, n), entry: e })));
		expect(await store.addWaiting([introduced("phone", 20)])).toEqual({
			kept: ["phone"],
			full: [],
		});
		const full = inGroup();
		await full.store.setWaiting(Array.from({ length: 8 }, (_, n) => introduced(`w${n}`, n)));
		expect(await full.store.addWaiting([introduced("phone", 20)])).toEqual({
			kept: [],
			full: ["phone"],
		});
	});

	it("doesn't count as kept an introduction the list keeps another device under that id for", async () => {
		const { store } = inGroup();
		await store.addWaiting([waiting("phone", 1)]);
		const impostor = { ...introduced("phone", 2), entry: { ...entry("phone"), publicKey: "pk-x" } };
		expect(await store.addWaiting([impostor])).toEqual({ kept: [], full: [] });
	});

	it("declining one forgets it on this device alone, and doesn't keep it again", async () => {
		const { m, store } = inGroup();
		await store.addWaiting([introduced("phone", 1)]);
		await store.decline("phone");
		expect(await store.waiting()).toEqual([]);
		expect(roster(m).revoked).toEqual([]);
		expect(await store.isDeclined(entry("phone").publicKey)).toBe(true);
		expect(await store.addWaiting([introduced("phone", 2)])).toEqual({ kept: [], full: [] });
		// A member's roster naming it is the user's own word elsewhere: that one is kept.
		expect((await store.addWaiting([waiting("phone", 3)])).kept).toEqual(["phone"]);
	});

	it("lets in a device a member named as soon as a record this device trusts names it", async () => {
		const { m, store } = inGroup([entry("laptop")], true);
		await store.addWaiting([waiting("phone", 1)]);
		expect(roster(m).devices.map((d) => d.id)).toEqual(["laptop"]);
		// Its introduction lends the record: it comes in by the member's word, no tap needed.
		expect((await store.addWaiting([introduced("phone", 2)])).kept).toEqual(["phone"]);
		expect(
			roster(m)
				.devices.map((d) => d.id)
				.sort(),
		).toEqual(["laptop", "phone"]);
		expect(await store.waiting()).toEqual([]);
	});
});
