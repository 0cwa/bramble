// Hearing out a device the roster doesn't hold (docs/p2p-sync-revocation-hardening.md, "A device the
// roster doesn't hold"), over real sessions on in-memory pipes and fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRelay, identityWasm, peerPipe, relayWasm } from "../../test/transport-fakes";
import { canonicalRosterEntry, decodeRoster, encodeRoster, mergeRemoteRoster } from "..";
import {
	type AdmissionRecord,
	type AdmissionState,
	admittedDevice,
	canonicalAdmit,
} from "../admission";
import { mergeWaiting, type WaitingDevice, WaitingListSchema } from "../admission-store";
import type { RosterEntry, RosterPayload } from "../roster";
import type { MeshSession } from "./peer-session";
import { type RosterSyncOptions, type RosterSyncWasm, startRosterSync } from "./roster-sync";

const TICK = 4000;
const DEC_1 = Date.UTC(2026, 11, 1);
/** A stand-in for Ed25519: a signature is the key and the message it signs. */
const sign = (key: string, message: string) => `${key}|${message}`;
/** Keys in these tests are 8 characters; the real Noise refuses a "key" of any other shape. */
const looksLikeKey = (k: string) => /^[A-Za-z0-9+/]{8}$/.test(k);
const wasm = (): RosterSyncWasm => {
	const base = relayWasm(identityWasm());
	return {
		...base,
		roster_verify: (key: string, message: string, sig: string) => sig === sign(key, message),
		handshake_start_initiator: (priv: string, remote: string) => {
			if (!looksLikeKey(remote)) throw new Error("bad remote static");
			return base.handshake_start_initiator(priv, remote);
		},
		handshake_start_responder: (priv: string, remote: string) => {
			if (!looksLikeKey(remote)) throw new Error("bad remote static");
			return base.handshake_start_responder(priv, remote);
		},
	} as RosterSyncWasm;
};
const entry = (id: string, publicKey: string, addedAt = DEC_1 - 86_400_000): RosterEntry => {
	const unsigned: RosterEntry = {
		id,
		publicKey,
		label: id.slice(0, 16),
		addedAt,
		hlc: { wall: addedAt, counter: 0, node: id.slice(0, 16) },
		sigKey: `sig-${publicKey}`,
	};
	return { ...unsigned, sig: sign(`sig-${publicKey}`, canonicalRosterEntry(unsigned)) };
};
const admit = (key: string, ...entries: RosterEntry[]): AdmissionRecord => {
	const devices = entries.map(admittedDevice);
	return { kind: "admit", key, devices, sig: sign(key, canonicalAdmit(devices)) };
};
const keyed = (key: string): AdmissionState => ({ slotId: "slot", key, previous: [] });

interface Device {
	pub: string;
	roster: RosterPayload;
	waiting: WaitingDevice[];
	state: AdmissionState | null;
	log: string[];
}
const device = (pub: string, roster: RosterPayload, key: string | null): Device => ({
	pub,
	roster,
	waiting: [],
	state: key === null ? null : keyed(key),
	log: [],
});

const sessions: MeshSession[] = [];
async function run(
	d: Device,
	where: Pick<RosterSyncOptions, "peerSource" | "join">,
	host: RosterSyncWasm = wasm(),
): Promise<void> {
	sessions.push(
		await startRosterSync({
			relayUrl: "wss://relay.invalid",
			groupKeyB64: "unused",
			devicePrivB64: `priv-${d.pub}`,
			devicePubB64: d.pub,
			roster: d.roster,
			wasm: host,
			report: (line) => d.log.push(line),
			fetchLocalPayload: async () => `vault-of-${d.pub}`,
			pushRemotePayload: async () => {},
			fetchLocalRoster: async () => encodeRoster(d.roster),
			pushRemoteRoster: async (json) => {
				d.roster = mergeRemoteRoster(d.roster, decodeRoster(json));
			},
			fetchAdmission: async () => d.state,
			pushWaiting: async (json) => {
				d.waiting = mergeWaiting(d.waiting, WaitingListSchema.parse(JSON.parse(json)));
			},
			...where,
		}),
	);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setInterval", "setTimeout", "Date"] });
	vi.setSystemTime(DEC_1);
});
afterEach(() => {
	for (const s of sessions.splice(0)) s.stop();
	vi.useRealTimers();
});

describe("the desktop link has no vault in it", () => {
	it("a browser syncing another vault isn't kept waiting in the vault the desktop has open", async () => {
		// The desktop has one sync identity for all its vaults (clients/desktop/src/sync/keys.ts); the
		// extension has one per vault. Both vaults are synced between the two; the desktop has Work
		// open, the browser Personal.
		const desk = entry("desk", "DeskKey1");
		const browserWork = entry("bw", "BrowWork");
		const browserPersonal = entry("bp", "BrowPers");
		const work = device(
			"DeskKey1",
			{ devices: [desk, browserWork], revoked: [], records: [admit("K-work", desk, browserWork)] },
			"K-work",
		);
		const personal = device(
			"BrowPers",
			{
				devices: [desk, browserPersonal],
				revoked: [],
				records: [admit("K-personal", desk, browserPersonal)],
			},
			"K-personal",
		);
		const { a, b } = peerPipe();
		await run(work, {
			peerSource: async ({ onPeer }) => {
				onPeer({ ...a, remotePubkey: "desktop" });
				return { stop() {} };
			},
		});
		await run(personal, {
			peerSource: async ({ onPeer }) => {
				onPeer({ ...b, remotePubkey: "desktop" });
				return { stop() {} };
			},
		});
		await vi.advanceTimersByTimeAsync(3 * TICK);
		expect(work.waiting).toEqual([]);
	});

	it("turns away a device the roster doesn't hold over the link before any handshake", async () => {
		const Y = entry("ywk", "yWkabXxI");
		const A = entry("i2u", "I2u3ertS");
		const y = device("yWkabXxI", { devices: [Y], revoked: [], records: [admit("K", Y)] }, "K");
		const a = device("I2u3ertS", { devices: [A, Y], revoked: [], records: [admit("K", A)] }, "K");
		const host = wasm();
		const shakes = [
			vi.spyOn(host, "handshake_start_initiator"),
			vi.spyOn(host, "handshake_start_responder"),
		];
		const { a: endY, b: endA } = peerPipe();
		await run(
			y,
			{
				peerSource: async ({ onPeer }) => {
					onPeer({ ...endY, remotePubkey: a.pub });
					return { stop() {} };
				},
			},
			host,
		);
		await run(a, {
			peerSource: async ({ onPeer }) => {
				onPeer({ ...endA, remotePubkey: y.pub });
				return { stop() {} };
			},
		});
		await vi.advanceTimersByTimeAsync(3 * TICK);
		expect(y.waiting).toEqual([]);
		for (const shake of shakes) expect(shake).not.toHaveBeenCalled();
		expect(y.log).toContain("⚠ I2u3ertS not in roster, ignoring");

		// The same two over the relay: there, it is heard.
		const relayY = fakeRelay();
		const relayA = fakeRelay();
		await run(y, { join: relayY.join });
		await run(a, { join: relayA.join });
		const { a: overY, b: overA } = peerPipe();
		relayY.dial({ ...overY, remotePubkey: a.pub });
		relayA.dial({ ...overA, remotePubkey: y.pub });
		await vi.advanceTimersByTimeAsync(3 * TICK);
		expect(y.waiting.map((w) => w.entry.id)).toEqual([A.id]);
	});
});
