/** @vitest-environment happy-dom */
// The source side of a move between vaults: the stamps a move is sealed with, and the delete that
// only takes an entry still at that stamp. See docs/multiple-vaults.md.
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { Platform } from "../context/PlatformContext";
import { formatHlc, HybridClock } from "../sync";
import { decodeEntriesPayload, encodeEntriesPayload } from "../sync/entries-payload";
import { mountVault } from "../test/vault-harness";
import { base64ToBytes, bytesToBase64 } from "../util/bytes";
import { VAULT_REGISTRY_KEY } from "../vault/vault-registry";
import {
	decodeVaultBlob,
	encodeVaultBlob,
	LEN_IV,
	LEN_SALT,
	LEN_SLOT_ID,
	LEN_VERIFIER,
	LEN_WRAP_IV,
	LEN_WRAPPED_VEK,
	SLOT_KIND_PASSWORD,
} from "../vault-format";

afterEach(cleanup);

const te = new TextEncoder();
const td = new TextDecoder();
const bytes = (n: number, base = 0) => Uint8Array.from({ length: n }, (_, i) => (base + i) & 0xff);
const clock = new HybridClock("seed", () => 1000);
const stampA = clock.send();
const stampB = clock.send();
const login = (name: string) =>
	`ct:${JSON.stringify({ type: "login", name, urls: [], username: "u", password: "p" })}`;

function makePlatform() {
	const payload = encodeEntriesPayload({
		entries: [
			{ id: "a", ciphertext: login("A"), iv: "iv", wrappedDek: "wd", dekIv: "di", hlc: stampA },
			{ id: "b", ciphertext: login("B"), iv: "iv", wrappedDek: "wd", dekIv: "di", hlc: stampB },
		],
		tombstones: [],
	});
	let disk = encodeVaultBlob({
		slots: [
			{
				kind: SLOT_KIND_PASSWORD,
				slotId: bytes(LEN_SLOT_ID, 0x10),
				salt: bytes(LEN_SALT, 0x20),
				verifier: bytes(LEN_VERIFIER, 0x30),
				wrapIv: bytes(LEN_WRAP_IV, 0x40),
				wrappedVek: bytes(LEN_WRAPPED_VEK, 0x50),
			},
		],
		entriesIv: bytes(LEN_IV, 0x70),
		entriesCiphertext: te.encode(payload),
	});
	const meta = new Map<string, unknown>([
		[VAULT_REGISTRY_KEY, { vaults: [{ id: "v1", label: "", createdAt: 1 }] }],
		["sync.deviceId:v1", "test-device"],
	]);
	const platform = {
		target: "chromium",
		storage: {
			getMeta: async (k: string) => meta.get(k),
			setMeta: async (k: string, v: unknown) => void meta.set(k, v),
			removeMeta: async (k: string) => void meta.delete(k),
			hasVaultHandle: async () => true,
			readVaultBlob: async () => disk,
			writeVaultBlob: async (b: Uint8Array) => {
				disk = b;
			},
			restoreVaultFromBackup: async () => false,
		},
		crypto: {
			isLocked: async () => false,
			onExternalLock: () => () => {},
			onExternalChange: () => () => {},
			unwrapVekPassword: async () => true,
			encryptEntry: async (json: string) => ({
				ciphertext: `ct:${json}`,
				iv: "iv",
				wrappedDek: "wd",
				dekIv: "di",
			}),
			encryptWithVek: async (plaintext: string) => ({
				iv: bytesToBase64(bytes(LEN_IV)),
				ciphertext: bytesToBase64(te.encode(plaintext)),
			}),
			decryptWithVek: async (_iv: string, ciphertext: string) =>
				td.decode(base64ToBytes(ciphertext)),
			decryptEntries: async (arr: { ciphertext: string }[]) =>
				arr.map((a) => a.ciphertext.slice(3)),
			lock: async () => {},
		},
		autofill: {
			clearIndex: async () => {},
			beginIndexUpdate: async () => undefined,
			setIndex: async () => {},
		},
		shell: {
			setActiveVault: async () => {},
			onSyncStatus: () => () => {},
			flushPendingCornerCapture: async () => false,
		},
		clipboard: {},
	} as unknown as Platform;
	const onDisk = () => decodeEntriesPayload(td.decode(decodeVaultBlob(disk).entriesCiphertext));
	return { platform, onDisk };
}

it("reads each entry's stamp from disk", async () => {
	const { platform } = makePlatform();
	const { actions, state } = mountVault(platform);
	await waitFor(() => expect(state().entries).toHaveLength(2));
	const disk = await actions().readOpenVaultFromDisk();
	expect(formatHlc(disk.stamps.get("a")!)).toBe(formatHlc(stampA));
	expect(formatHlc(disk.stamps.get("b")!)).toBe(formatHlc(stampB));
});

it("deletes an entry still at the stamp it moved at, and keeps one edited since", async () => {
	const { platform, onDisk } = makePlatform();
	const { actions, state } = mountVault(platform);
	await waitFor(() => expect(state().entries).toHaveLength(2));

	const removed = await actions().deleteEntriesIfUnchanged(
		new Map([
			["a", formatHlc(stampA)],
			["b", "1:0:another-device"],
		]),
	);

	expect(removed).toBe(1);
	await waitFor(() => expect(state().entries.map((e) => e.id)).toEqual(["b"]));
	expect(onDisk().tombstones.map((t) => t.id)).toEqual(["a"]);
});

it("writes nothing when nothing is still as it moved", async () => {
	const { platform, onDisk } = makePlatform();
	const { actions, state } = mountVault(platform);
	await waitFor(() => expect(state().entries).toHaveLength(2));
	const before = JSON.stringify(onDisk());

	expect(await actions().deleteEntriesIfUnchanged(new Map([["a", "1:0:another-device"]]))).toBe(0);
	expect(JSON.stringify(onDisk())).toBe(before);
});
