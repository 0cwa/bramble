/** @vitest-environment happy-dom */
import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../context/PlatformContext";
import type { RosterEntry, RosterPayload, SyncedSettings } from "../sync";
import { mountVaultActions } from "../test/vault-harness";
import { VAULT_REGISTRY_KEY } from "../vault/vault-registry";

afterEach(cleanup);

// The on-disk byte layout is not under test; the roster and the synced settings are. A non-empty
// entries section, so the load reads the settings from decryptWithVek.
vi.mock("../vault-format", async (importOriginal) => ({
	...(await importOriginal<typeof import("../vault-format")>()),
	decodeVaultBlob: () => ({
		slots: [],
		entriesIv: new Uint8Array(12),
		entriesCiphertext: new Uint8Array([1]),
	}),
	encodeVaultBlob: () => new Uint8Array([1, 2, 3]),
}));

// Issue #283: a desktop or phone keeps one key for every vault. One that removed its vault and
// joined the group again came back under a new id beside its old row, both marked "This device",
// with the name the user gave it left on the old one.

const OWN_PUB = "b3duLXB1Yg==";
const OWN_ID = "laptop-now";
const OLD_ID = "laptop-before";
const GROUP_KEY = "sync.group:v1";
const STAMP = { wall: 1, counter: 0, node: "phone" };

const row = (id: string, publicKey: string, wall: number): RosterEntry => ({
	id,
	publicKey,
	label: "Linux desktop",
	addedAt: wall,
	hlc: { wall, counter: 0, node: id },
	sigKey: "c2lnLWtleQ==",
	sig: "c2ln",
});

const PHONE = row("phone", "cGhvbmUtcHVi", 900);
const BOTH: RosterPayload = {
	devices: [PHONE, row(OLD_ID, OWN_PUB, 1000), row(OWN_ID, OWN_PUB, 2000)],
	revoked: [],
};

function makePlatform(
	opts: { roster?: RosterPayload; settings?: SyncedSettings; otherVaultUses?: string } = {},
) {
	let group = { groupKey: "Z2s=", roster: opts.roster ?? BOTH };
	const writes: Array<{ key: string; value: unknown }> = [];
	const sealed: string[] = [];
	const vaults = [{ id: "v1", label: "", createdAt: 1 }];
	if (opts.otherVaultUses) vaults.push({ id: "v2", label: "", createdAt: 2 });
	const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
	const storage = {
		hasVaultHandle: vi.fn(async () => true),
		getMeta: vi.fn(async (k: string) => {
			if (k === VAULT_REGISTRY_KEY) return { vaults };
			if (k === GROUP_KEY) return copy(group);
			if (k === "sync.deviceId:v1") return OWN_ID;
			if (k === "sync.deviceId:v2") return opts.otherVaultUses;
			return undefined;
		}),
		setMeta: vi.fn(async (key: string, value: unknown) => {
			writes.push({ key, value: copy(value) });
			if (key === GROUP_KEY) group = value as typeof group;
		}),
		readVaultBlob: vi.fn(async () => new Uint8Array([1])),
		writeVaultBlob: vi.fn(async () => {}),
		restoreVaultFromBackup: vi.fn(async () => false),
	};
	const payload = JSON.stringify({ entries: [], tombstones: [], settings: opts.settings ?? {} });
	const crypto = {
		isLocked: vi.fn(async () => false),
		onExternalLock: vi.fn(() => () => {}),
		onExternalChange: vi.fn(() => () => {}),
		decryptEntries: vi.fn(async () => []),
		decryptWithVek: vi.fn(async () => payload),
		encryptWithVek: vi.fn(async (plaintext: string) => {
			sealed.push(plaintext);
			return { iv: "AAAAAAAAAAAAAAAA", ciphertext: "AAAA" };
		}),
	};
	const shell = {
		setActiveVault: vi.fn(async () => {}),
		getActiveVault: vi.fn(async () => "v1"),
		flushPendingCornerCapture: vi.fn(async () => {}),
		stopSyncSpike: vi.fn(async () => {}),
		syncDevicePublicKey: vi.fn(async () => OWN_PUB),
		syncSigningPublicKey: vi.fn(async () => "c2lnLWtleQ=="),
		signRoster: vi.fn(async () => "c2ln"),
	};
	const platform = {
		storage,
		crypto,
		autofill: { clearIndex: vi.fn(async () => {}), setIndex: vi.fn(async () => {}) },
		shell,
		clipboard: {},
	} as unknown as Platform;
	const roster = () => group.roster;
	/** The name given to `id` in the last settings this run sealed into the vault. */
	const sealedName = (id: string) => {
		const last = sealed.at(-1);
		const settings = last
			? (JSON.parse(last) as { settings?: SyncedSettings }).settings
			: undefined;
		return settings?.[`device.name:${id}`]?.value;
	};
	return { platform, writes, roster, sealed, sealedName };
}

async function mount(platform: Platform): Promise<void> {
	mountVaultActions(platform);
	for (let i = 0; i < 4; i++) await act(async () => {});
}

const activeIds = (r: RosterPayload) => r.devices.map((d) => d.id).sort();

describe("this device's old row", () => {
	it("is retired by id, keeping the key its current row uses", async () => {
		const { platform, roster } = makePlatform();
		await mount(platform);

		await vi.waitFor(() => expect(activeIds(roster())).toEqual([OWN_ID, "phone"]));
		expect(roster().revoked.map((t) => t.id)).toEqual([OLD_ID]);
		expect(roster().revokedKeys).toBeUndefined();
	});

	it("hands the name it was given to the current row", async () => {
		const { platform, sealedName } = makePlatform({
			settings: { [`device.name:${OLD_ID}`]: { hlc: STAMP, value: "Laptop" } },
		});
		await mount(platform);

		await vi.waitFor(() => expect(sealedName(OWN_ID)).toBe("Laptop"));
	});

	it("leaves a name the current row already has", async () => {
		const { platform, roster, sealed } = makePlatform({
			settings: {
				[`device.name:${OLD_ID}`]: { hlc: STAMP, value: "Laptop" },
				[`device.name:${OWN_ID}`]: { hlc: STAMP, value: "Work laptop" },
			},
		});
		await mount(platform);

		await vi.waitFor(() => expect(roster().revoked.map((t) => t.id)).toEqual([OLD_ID]));
		await act(async () => {});
		expect(sealed).toEqual([]);
	});

	it("stays while another vault on this device uses its id", async () => {
		const { platform, writes } = makePlatform({ otherVaultUses: OLD_ID });
		await mount(platform);

		expect(writes.filter((w) => w.key === GROUP_KEY)).toEqual([]);
	});

	it("stays while the roster doesn't hold this device under its own id", async () => {
		const { platform, writes } = makePlatform({
			roster: { devices: [PHONE, row(OLD_ID, OWN_PUB, 1000)], revoked: [] },
		});
		await mount(platform);

		expect(writes.filter((w) => w.key === GROUP_KEY)).toEqual([]);
	});
});
