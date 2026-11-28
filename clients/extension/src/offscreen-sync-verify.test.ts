import { type AdmissionRecord, canonicalAdmit } from "@core/sync/admission";
import {
	canonicalRosterEntry,
	decodeRoster,
	encodeRoster,
	type RosterEntry,
} from "@core/sync/roster";
import { describe, expect, it, vi } from "vitest";

// A stand-in verifier: a signature is `<key>|<message>`, and one key is malformed.
const { stub } = vi.hoisted(() => ({
	stub: {
		roster_verify: (key: string, message: string, sig: string) => {
			if (key === "malformed") throw new Error("not a key");
			return sig === `${key}|${message}`;
		},
	},
}));
vi.mock("./wasm-loader", () => ({ loadWasm: async () => stub }));

import { handleHostMessage } from "./offscreen-core";

const device = (id: string, sigKey?: string): RosterEntry => ({
	id,
	publicKey: `pk-${id}`,
	label: id,
	addedAt: 1,
	hlc: { wall: 1, counter: 0, node: id },
	...(sigKey ? { sigKey } : {}),
});
const signed = (e: RosterEntry): RosterEntry => ({
	...e,
	sig: `${e.sigKey}|${canonicalRosterEntry(e)}`,
});

describe("offscreen mailbox verification", () => {
	it("SYNC_SIG_VERIFY checks a roster signature", async () => {
		const verify = (publicB64: string, message: string, sigB64: string) =>
			handleHostMessage("SYNC_SIG_VERIFY", { publicB64, message, sigB64 });
		expect(await verify("K", "m", "K|m")).toEqual({ ok: true, data: true });
		expect(await verify("K", "other", "K|m")).toEqual({ ok: true, data: false });
		expect(await verify("malformed", "m", "x")).toEqual({ ok: true, data: false });
	});

	it("SYNC_ROSTER_VERIFY drops an entry whose signature fails", async () => {
		const a = signed(device("a", "KA"));
		const local = { devices: [a], revoked: [] };
		const forged = { ...signed(device("c", "KC")), sig: "forged" };
		// Admission is required, so the new device comes with a record under this device's key.
		const devices = [{ id: "b", publicKey: "pk-b", sigKey: "KB", addedAt: 1 }];
		const record: AdmissionRecord = {
			kind: "admit",
			key: "K",
			devices,
			sig: `K|${canonicalAdmit(devices)}`,
		};
		const remote = {
			devices: [a, signed(device("b", "KB")), forged],
			revoked: [],
			records: [record],
		};
		const res = await handleHostMessage("SYNC_ROSTER_VERIFY", {
			rosterJson: encodeRoster(remote),
			localJson: encodeRoster(local),
			admissionJson: JSON.stringify({ slotId: "s", key: "K", previous: [] }),
		});
		expect(res.ok).toBe(true);
		const judged = res.data as { roster: string; waiting: unknown[] };
		const ids = decodeRoster(judged.roster).devices.map((d) => d.id);
		expect(ids.sort()).toEqual(["a", "b"]);
		expect(judged.waiting).toEqual([]);
	});

	it("SYNC_ROSTER_VERIFY keeps only records under this device's key", async () => {
		const local = { devices: [device("a")], revoked: [] };
		const b = signed(device("b", "KB"));
		const admit = (key: string): AdmissionRecord => {
			const devices = [{ id: "b", publicKey: "pk-b", sigKey: "KB", addedAt: 1 }];
			return { kind: "admit", key, devices, sig: `${key}|${canonicalAdmit(devices)}` };
		};
		const remote = { devices: [device("a"), b], revoked: [], records: [admit("K"), admit("J")] };
		const res = await handleHostMessage("SYNC_ROSTER_VERIFY", {
			rosterJson: encodeRoster(remote),
			localJson: encodeRoster(local),
			admissionJson: JSON.stringify({ slotId: "s", key: "K", previous: [] }),
		});
		const judged = res.data as { roster: string };
		expect(decodeRoster(judged.roster).records).toEqual([admit("K")]);
	});
});
