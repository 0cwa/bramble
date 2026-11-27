/** @vitest-environment happy-dom */
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SyncEvent } from "../adapters/shell";
import type { Platform } from "../context/PlatformContext";
import type { AdmissionRecord } from "../sync/admission";
import { canonicalLink } from "../sync/admission";
import { encodePairingCode } from "../sync/enrollment";
import type { RosterEntry, RosterPayload } from "../sync/roster";
import { PER_VAULT_SYNC_KEYS } from "../sync/sync-keys";
import { mountVault } from "../test/vault-harness";
import { VAULT_REGISTRY_KEY } from "../vault/vault-registry";

afterEach(cleanup);

// The group admission key (docs/p2p-sync-revocation-hardening.md, "Group admission key"): derived
// whenever the master password is typed, so a device can check new devices by itself. The host's
// derive and sign are stubbed: the key is `adm-<password>` and a signature `sig-<password>`.

const SLOT_ID = new Uint8Array(16).fill(7);
const SLOT_ID_B64 = btoa(String.fromCharCode(...SLOT_ID));

vi.mock("../vault-format", async (importOriginal) => ({
	...(await importOriginal<typeof import("../vault-format")>()),
	decodeVaultBlob: () => ({
		slots: [
			{
				kind: 0x01,
				slotId: new Uint8Array(16).fill(7),
				salt: new Uint8Array(16).fill(9),
				verifier: new Uint8Array(32),
				wrapIv: new Uint8Array(12),
				wrappedVek: new Uint8Array(32),
			},
		],
		entriesIv: new Uint8Array(12),
		entriesCiphertext: new Uint8Array(0),
	}),
}));

const OWN_PUB = "b3duLXB1Yg==";
const own: RosterEntry = {
	id: "device-1",
	publicKey: OWN_PUB,
	label: "This device",
	addedAt: 1,
	hlc: { wall: 1000, counter: 0, node: "device-1" },
	sigKey: "b2xkLWtleQ==",
	sig: "b2xkLXNpZw==",
};
const peer: RosterEntry = {
	id: "device-2",
	publicKey: "cGVlci1wdWI=",
	label: "Phone",
	addedAt: 2,
	hlc: { wall: 1001, counter: 0, node: "device-2" },
};

function makePlatform(group: { groupKey: string; roster: RosterPayload } | null) {
	let locked = true;
	const meta = new Map<string, unknown>([
		[VAULT_REGISTRY_KEY, { vaults: [{ id: "v1", label: "", createdAt: 1 }] }],
		["sync.deviceId:v1", "device-1"],
	]);
	if (group) meta.set("sync.group:v1", group);
	const syncAdmissionPublicKey = vi.fn(async (password: string) => `adm-${password}`);
	const syncAdmissionSign = vi.fn(async (password: string) => `sig-${password}`);
	const syncDevicePublicKey = vi.fn(async () => OWN_PUB);
	let listener: ((ev: SyncEvent) => void) | null = null;
	const joinAnswer: { event: SyncEvent | null } = { event: null };
	const startEnrollJoin = vi.fn(async () => {
		if (joinAnswer.event) listener?.(joinAnswer.event);
	});
	const platform = {
		target: "chromium",
		storage: {
			getMeta: async (k: string) => structuredClone(meta.get(k)),
			setMeta: async (k: string, v: unknown) => void meta.set(k, structuredClone(v)),
			removeMeta: async (k: string) => void meta.delete(k),
			hasVault: async () => true,
			readVaultBlob: async () => new Uint8Array([1]),
			writeVaultBlob: async () => {},
		},
		crypto: {
			isLocked: async () => locked,
			onExternalLock: () => () => {},
			onExternalChange: () => () => {},
			unwrapVekPassword: async (i: { password: string }) => {
				locked = !i.password.startsWith("master");
				return !locked;
			},
			decryptEntries: async () => [],
			lock: async () => {
				locked = true;
			},
		},
		autofill: { clearIndex: async () => {}, setIndex: async () => {} },
		shell: {
			setActiveVault: async () => {},
			onSyncStatus: () => () => {},
			flushPendingCornerCapture: async () => false,
			syncDevicePublicKey,
			syncSigningPublicKey: async () => "bmV3LWtleQ==",
			signRoster: async () => "bmV3LXNpZw==",
			syncAdmissionPublicKey,
			syncAdmissionSign,
			startEnrollJoin,
			startEnrollInvite: vi.fn(async () => {}),
			stopSyncSpike: async () => {},
			syncRosterChanged: async () => {},
			onSyncEvent: (cb: (ev: SyncEvent) => void) => {
				listener = cb;
				return () => {
					listener = null;
				};
			},
		},
		clipboard: {},
	} as unknown as Platform;
	return {
		platform,
		meta,
		syncAdmissionPublicKey,
		syncAdmissionSign,
		syncDevicePublicKey,
		startEnrollJoin,
		joinAnswer,
	};
}

async function unlocked(group: { groupKey: string; roster: RosterPayload } | null) {
	const p = makePlatform(group);
	const vault = mountVault(p.platform);
	await waitFor(() => expect(vault.state().ready).toBe(true));
	await act(() => vault.actions().unlock("master"));
	await act(async () => {});
	await act(async () => {});
	return { ...p, ...vault };
}

const records = (meta: Map<string, unknown>) =>
	((meta.get("sync.group:v1") as { roster: RosterPayload }).roster.records ??
		[]) as AdmissionRecord[];

describe("the group admission key", () => {
	it("a password unlock in a group derives the key and publishes this device's record", async () => {
		const { meta } = await unlocked({
			groupKey: "Z2s=",
			roster: { devices: [own, peer], revoked: [] },
		});
		await waitFor(() =>
			expect(meta.get("sync.admission:v1")).toEqual({
				slotId: SLOT_ID_B64,
				key: "adm-master",
				previous: [],
			}),
		);
		await waitFor(() => expect(records(meta)).toHaveLength(1));
		const [record] = records(meta);
		expect(record).toMatchObject({ kind: "admit", key: "adm-master", sig: "sig-master" });
		expect(record?.kind === "admit" && record.devices.map((d) => d.id)).toEqual(["device-1"]);
	});

	it("a second unlock under the same slot derives nothing", async () => {
		const v = await unlocked({ groupKey: "Z2s=", roster: { devices: [own, peer], revoked: [] } });
		await waitFor(() => expect(records(v.meta)).toHaveLength(1));
		await act(() => v.actions().lock());
		await act(() => v.actions().unlock("master"));
		await act(async () => {});
		expect(v.syncAdmissionPublicKey).toHaveBeenCalledTimes(1);
	});

	it("a vault that is not in a group derives nothing", async () => {
		const v = await unlocked(null);
		expect(v.syncAdmissionPublicKey).not.toHaveBeenCalled();
		expect(v.syncDevicePublicKey).not.toHaveBeenCalled();
	});

	it("deriving the key drops the untrusted records it was holding", async () => {
		const junk: AdmissionRecord = {
			kind: "admit",
			key: "made-up",
			devices: [{ id: "device-2", publicKey: peer.publicKey, addedAt: 2 }],
			sig: "s",
		};
		const { meta } = await unlocked({
			groupKey: "Z2s=",
			roster: { devices: [own, peer], revoked: [], records: [junk] },
		});
		await waitFor(() =>
			expect(records(meta).map((r) => r.kind === "admit" && r.key)).toEqual(["adm-master"]),
		);
	});

	it("a device that re-stamps its entry removes a legacy admission from it", async () => {
		const legacy = { ...own, sigKey: undefined, sig: undefined, admission: { by: "x", sig: "y" } };
		const { meta } = await unlocked({
			groupKey: "Z2s=",
			roster: { devices: [legacy, peer], revoked: [] },
		});
		await waitFor(() => {
			const stored = (meta.get("sync.group:v1") as { roster: RosterPayload }).roster.devices.find(
				(d) => d.publicKey === OWN_PUB,
			);
			expect(stored?.sig).toBe("bmV3LXNpZw==");
			expect(stored?.admission).toBeUndefined();
		});
	});

	it("deleting a vault removes its admission state and waiting list", () => {
		expect(PER_VAULT_SYNC_KEYS).toEqual(expect.arrayContaining(["sync.admission", "sync.waiting"]));
	});
});

const CODE = encodePairingCode({
	v: 1,
	groupKey: "Z3JvdXA=",
	inviterPub: "cHVi",
	psk: "cHNr",
	relay: "wss://relay.example",
});

describe("joining and inviting with the group key", () => {
	async function ready() {
		const p = makePlatform(null);
		const vault = mountVault(p.platform);
		await waitFor(() => expect(vault.state().ready).toBe(true));
		return { ...p, ...vault };
	}

	it("a joined device stores its key and its record", async () => {
		const v = await ready();
		v.joinAnswer.event = {
			kind: "joined",
			vaultBlobB64: btoa("vault"),
			roster: { devices: [peer], revoked: [] },
		};
		await act(() => v.actions().joinGroup(CODE, { kind: "password", password: "master" }));
		const calls = v.startEnrollJoin.mock.calls as unknown as Array<
			[{ ownRecord?: AdmissionRecord }]
		>;
		const sent = calls[0]?.[0];
		expect(sent?.ownRecord).toMatchObject({ kind: "admit", key: "adm-master", sig: "sig-master" });
		expect(v.meta.get("sync.admission:v1")).toEqual({
			slotId: SLOT_ID_B64,
			key: "adm-master",
			previous: [],
		});
		expect(records(v.meta).map((r) => r.kind === "admit" && r.key)).toEqual(["adm-master"]);
	});

	it("a failed join stores neither", async () => {
		const v = await ready();
		v.joinAnswer.event = { kind: "join-error", message: "nope" };
		await act(async () => {
			await expect(
				v.actions().joinGroup(CODE, { kind: "password", password: "master" }),
			).rejects.toThrow();
		});
		expect(v.meta.has("sync.admission:v1")).toBe(false);
		expect(v.meta.has("sync.group:v1")).toBe(false);
	});

	it("a device on an old password refuses to invite", async () => {
		const moved: AdmissionRecord = {
			kind: "link",
			from: "adm-master",
			to: "adm-new",
			sig: `sig-${canonicalLink("adm-master", "adm-new")}`,
		};
		const v = await unlocked({
			groupKey: "Z2s=",
			roster: { devices: [own, peer], revoked: [], records: [moved] },
		});
		await act(async () => {
			await expect(
				v.actions().inviteDevice("wss://relay.example", undefined, "master"),
			).rejects.toThrow(/old master password/);
		});
	});
});
