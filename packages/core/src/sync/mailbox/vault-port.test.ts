import { describe, expect, it } from "vitest";
import { harness } from "../../vault/entry-mutations.harness";
import type { QuarantineRecord } from "../../vault/quarantine";
import type { EncryptedEntry } from "../../vault-format";
import { createVaultSyncPort } from "../apply-remote";
import type { Hlc } from "../hlc";
import type { RosterEntry, RosterPayload } from "../roster";
import { createMailboxVaultPort } from "./vault-port";

const hlc = (wall: number, node = "remote"): Hlc => ({ wall, counter: 0, node });
const env = (id: string, ciphertext: string, stamp = hlc(1)): EncryptedEntry => ({
	id,
	wrappedDek: "w",
	dekIv: "d",
	ciphertext,
	iv: "i",
	hlc: stamp,
});
const device = (id: string): RosterEntry => ({
	id,
	publicKey: `pk-${id}`,
	label: id,
	addedAt: 1,
	hlc: hlc(1, id),
});

function setup(
	opts: { verify?: (json: string, keepWaiting: boolean) => Promise<string | null> } = {},
) {
	const h = harness();
	let roster: RosterPayload = { devices: [device("laptop")], revoked: [] };
	let quarantine: string | null = null;
	const current = { value: true };
	const told = { value: 0 };
	const port = createMailboxVaultPort({
		sync: createVaultSyncPort({
			store: h.mutations,
			crypto: h.crypto,
			witnessRemote: async (stamps) => {
				for (const s of stamps) h.clock.witness(s);
			},
			onChanged: () => {
				told.value++;
			},
		}),
		rejected: new Set(),
		readEntries: () => h.mutations.readEntriesPayload(),
		readRoster: async () => roster,
		writeRoster: async (next) => {
			roster = next;
		},
		verifyRoster: opts.verify ?? (async (json) => json),
		quarantine: {
			readQuarantine: async () => quarantine,
			writeQuarantine: async (json: string) => {
				quarantine = json;
			},
		},
		vaultId: "v",
		current: () => current.value,
	});
	return {
		h,
		port,
		current,
		told,
		roster: () => roster,
		vaultIds: async () => (await h.mutations.readEntriesPayload()).entries.map((e) => e.id),
		quarantined: () => (quarantine === null ? [] : (JSON.parse(quarantine) as QuarantineRecord[])),
	};
}

const remoteRoster = (): RosterPayload => ({
	devices: [device("laptop"), device("phone")],
	revoked: [],
});

describe("mailbox vault port", () => {
	it("merges entries and roster and reports a refusal, quarantining it", async () => {
		const s = setup();
		const stray = env("stray", "x:not this vault's");
		const applied = await s.port.apply({
			entries: { entries: [env("good", "ct:{}"), stray], tombstones: [] },
			roster: remoteRoster(),
		});
		expect(applied).toEqual({ setAside: false, refused: [stray] });
		expect(await s.port.flush()).toBe(true);
		expect(await s.vaultIds()).toEqual(["good"]);
		expect(s.quarantined()).toEqual([expect.objectContaining({ id: "stray" })]);
		expect(
			s
				.roster()
				.devices.map((d) => d.id)
				.sort(),
		).toEqual(["laptop", "phone"]);
	});

	it("reports a future-dated entry as set aside", async () => {
		const s = setup();
		const ahead = env("later", "ct:{}", hlc(Date.now() + 3_600_000));
		const applied = await s.port.apply({
			entries: { entries: [ahead], tombstones: [] },
			roster: remoteRoster(),
		});
		expect(applied?.setAside).toBe(true);
		await s.port.flush();
		expect(await s.vaultIds()).toEqual([]);
	});

	it("returns null and writes nothing once the vault is no longer current", async () => {
		const s = setup();
		s.current.value = false;
		const applied = await s.port.apply({
			entries: { entries: [env("good", "ct:{}")], tombstones: [] },
			roster: remoteRoster(),
		});
		expect(applied).toBeNull();
		expect(await s.vaultIds()).toEqual([]);
		expect(s.roster().devices.map((d) => d.id)).toEqual(["laptop"]);
	});

	it("hands the app no roster to write when a message's roster changes nothing", async () => {
		const s = setup();
		const before = s.roster();
		await s.port.apply({
			entries: { entries: [], tombstones: [] },
			roster: { devices: [device("laptop")], revoked: [] },
		});
		expect(s.roster()).toBe(before);
	});

	it("previews a roster with a verified new device, without writing it", async () => {
		const s = setup();
		const preview = await s.port.previewRoster(remoteRoster());
		expect(preview.devices.map((d) => d.id).sort()).toEqual(["laptop", "phone"]);
		expect(s.roster().devices.map((d) => d.id)).toEqual(["laptop"]);
	});

	it("keeps a roster's waiting devices only from a merge, never a preview", async () => {
		// A preview checks a sender that may then be refused: what it names mustn't take a waiting slot.
		const kept: boolean[] = [];
		const s = setup({
			verify: async (json, keepWaiting) => {
				kept.push(keepWaiting);
				return json;
			},
		});
		await s.port.previewRoster(remoteRoster());
		await s.port.apply({ entries: { entries: [], tombstones: [] }, roster: remoteRoster() });
		expect(kept).toEqual([false, true]);
	});

	it("ignores a roster that verification refuses", async () => {
		const s = setup({ verify: async () => null });
		await s.port.apply({
			entries: { entries: [env("good", "ct:{}")], tombstones: [] },
			roster: remoteRoster(),
		});
		expect(s.roster().devices.map((d) => d.id)).toEqual(["laptop"]);
		await s.port.flush();
		expect(await s.vaultIds()).toEqual(["good"]);
		expect((await s.port.previewRoster(remoteRoster())).devices).toHaveLength(1);
	});

	it("writes a run of merges once, on flush, so a window redraws once", async () => {
		const s = setup();
		for (const [i, id] of ["a", "b", "c"].entries()) {
			await s.port.apply({
				entries: { entries: [env(id, "ct:{}", hlc(i + 1))], tombstones: [] },
				roster: remoteRoster(),
			});
		}
		expect(await s.vaultIds()).toEqual([]);
		expect(await s.port.flush()).toBe(true);
		expect((await s.vaultIds()).sort()).toEqual(["a", "b", "c"]);
		expect(s.told.value).toBe(1);
		// Nothing left over to write again.
		expect(await s.port.flush()).toBe(true);
		expect(s.told.value).toBe(1);
	});

	it("keeps a save made between the merges and the flush", async () => {
		const s = setup();
		await s.port.apply({
			entries: { entries: [env("posted", "ct:{}")], tombstones: [] },
			roster: remoteRoster(),
		});
		const now = await s.h.mutations.readEntriesPayload();
		await s.h.mutations.writeEntriesBlob({
			...now,
			entries: [...now.entries, env("typed", "ct:{}", hlc(2, "here"))],
		});
		await s.port.flush();
		expect((await s.vaultIds()).sort()).toEqual(["posted", "typed"]);
	});

	it("writes nothing on flush once the vault is no longer current", async () => {
		const s = setup();
		await s.port.apply({
			entries: { entries: [env("good", "ct:{}")], tombstones: [] },
			roster: remoteRoster(),
		});
		s.current.value = false;
		expect(await s.port.flush()).toBe(false);
		expect(await s.vaultIds()).toEqual([]);
		expect(s.told.value).toBe(0);
	});
});
