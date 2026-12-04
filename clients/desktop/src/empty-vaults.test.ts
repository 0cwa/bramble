import type { StorageAdapter } from "@core/adapters/storage";
import { describe, expect, it } from "vitest";
import { forgetEmptyVaults } from "./empty-vaults";

const NOW = 1_800_000_000_000;
const AN_HOUR_AGO = NOW - 60 * 60_000;
const REGISTRY = "vault.registry";

interface Disk {
	meta: Map<string, unknown>;
	files: Set<string>;
	snapshots: Set<string>;
	/** Vault ids whose file can't be checked. */
	unreadable?: Set<string>;
	/** Runs once, on the second read of the registry: another write landing mid-survey. */
	onSecondRegistryRead?: () => void;
}

function storageOver(disk: Disk): StorageAdapter {
	let registryReads = 0;
	return {
		hasVaultHandle: async (id?: string) => {
			if (id && disk.unreadable?.has(id)) throw new Error("permission denied");
			return id !== undefined && disk.files.has(id);
		},
		readVaultBackup: async (id?: string) =>
			id !== undefined && disk.snapshots.has(id) ? new Uint8Array([1]) : null,
		getMeta: async <T>(key: string) => {
			if (key === REGISTRY && ++registryReads === 2) disk.onSecondRegistryRead?.();
			return disk.meta.get(key) as T | undefined;
		},
		setMeta: async (key: string, value: unknown) => {
			disk.meta.set(key, value);
		},
	} as unknown as StorageAdapter;
}

const vault = (id: string, createdAt = AN_HOUR_AGO, number = 1) => ({
	id,
	label: "",
	createdAt,
	number,
});

function diskWith(vaults: ReturnType<typeof vault>[], extra: Partial<Disk> = {}): Disk {
	return {
		meta: new Map<string, unknown>([[REGISTRY, { vaults }]]),
		files: new Set(),
		snapshots: new Set(),
		...extra,
	};
}

const ids = (disk: Disk) =>
	(disk.meta.get(REGISTRY) as { vaults: { id: string }[] }).vaults.map((v) => v.id);

describe("forgetting empty vault records", () => {
	it("forgets a record with no file, no snapshot and no sync group", async () => {
		const disk = diskWith([vault("real", AN_HOUR_AGO, 1), vault("left-by-a-join", AN_HOUR_AGO, 2)]);
		disk.files.add("real");
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["real"]);
	});

	it("keeps one that has only a snapshot to restore from", async () => {
		const disk = diskWith([vault("crashed-mid-write")]);
		disk.snapshots.add("crashed-mid-write");
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["crashed-mid-write"]);
	});

	it("keeps one in a sync group", async () => {
		const disk = diskWith([vault("enrolled")]);
		disk.meta.set("sync.group:enrolled", { groupKey: "k", roster: { devices: [], revoked: [] } });
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["enrolled"]);
	});

	it("leaves a record young enough to be mid-create", async () => {
		const disk = diskWith([vault("being-made", NOW - 60_000)]);
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["being-made"]);
	});

	it("keeps a record whose file can't be checked, and still forgets the others", async () => {
		const disk = diskWith([vault("unreadable", AN_HOUR_AGO, 1), vault("empty", AN_HOUR_AGO, 2)], {
			unreadable: new Set(["unreadable"]),
		});
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["unreadable"]);
	});

	it("never rewrites a registry it can't read", async () => {
		const corrupt = { vaults: "not a list" };
		const disk = diskWith([]);
		disk.meta.set(REGISTRY, corrupt);
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(disk.meta.get(REGISTRY)).toBe(corrupt);
	});

	it("doesn't write over a registry that became unreadable while it looked", async () => {
		const corrupt = { vaults: "not a list" };
		const disk = diskWith([vault("empty")]);
		disk.onSecondRegistryRead = () => disk.meta.set(REGISTRY, corrupt);
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(disk.meta.get(REGISTRY)).toBe(corrupt);
	});

	it("keeps a vault added while it looked, dropping only the empty one", async () => {
		const disk = diskWith([vault("empty")]);
		disk.onSecondRegistryRead = () => {
			disk.meta.set(REGISTRY, { vaults: [vault("empty", AN_HOUR_AGO, 1), vault("new", NOW, 2)] });
		};
		await forgetEmptyVaults(storageOver(disk), NOW);
		expect(ids(disk)).toEqual(["new"]);
	});
});
