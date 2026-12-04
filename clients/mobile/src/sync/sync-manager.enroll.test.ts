import type { AdmissionRecord } from "@core/sync/admission";
import type { RosterEntry } from "@core/sync/roster";
import type { InviteAdmission, JoinerVerdict } from "@core/sync/transport/enroll-judge";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
	enrollOpts: null as {
		judge?: (entry: RosterEntry, record?: AdmissionRecord) => Promise<JoinerVerdict>;
		admission?: InviteAdmission;
		approve?: (sas: { digits: string; emoji: number[] }, label: string) => Promise<boolean>;
		onInviteExpired?: () => void;
	} | null,
	/** Every enroll session started, newest last, and how often each was stopped. */
	sessions: [] as { role: string; stopped: number }[],
	/** The vault lock listener the sync manager registered. */
	onLockChange: null as ((locked: boolean) => void) | null,
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/preferences", () => ({
	Preferences: { get: async () => ({ value: null }), set: async () => {}, remove: async () => {} },
}));
vi.mock("@core/sync/transport/enroll-host", () => ({
	startEnroll: async (role: string, opts: typeof h.enrollOpts) => {
		h.enrollOpts = opts;
		const started = { role, stopped: 0 };
		h.sessions.push(started);
		return {
			stop: () => {
				started.stopped++;
			},
		};
	},
}));
vi.mock("../adapters/storage", () => ({ mobileStorage: { getMeta: async () => undefined } }));
vi.mock("../adapters/crypto", () => ({ mobileCrypto: {} }));
vi.mock("../adapters/files", () => ({ mobileFiles: {} }));
vi.mock("../adapters/vault-session", () => ({
	notifyExternalChange: () => {},
	onVaultStateChange: (cb: (locked: boolean) => void) => {
		h.onLockChange = cb;
		return () => {};
	},
}));
vi.mock("../native-crypto", () => ({
	nativeSyncCrypto: {
		export_vek: async () => "VEK",
		roster_admission_sign: async (_password: string, _salt: string, message: string) =>
			`sig(${message})`,
	},
}));
vi.mock("../secure-storage", () => ({
	secureStorage: {
		get: async () => ({ privateKey: "p", publicKey: "P" }),
		set: async () => {},
		remove: async () => {},
	},
}));
vi.mock("../wasm-loader", () => ({ loadWasm: async () => ({}) }));

// Loaded once, outside any test: compiling this graph is slow under a parallel run, and inside a
// test it counts against that test's timeout.
const {
	approveEnrollment,
	endInviteOnLock,
	getPendingEnrollApproval,
	onSyncStatus,
	startEnrollInvite,
	startEnrollJoin,
} = await import("./sync-manager");

const JOINER: RosterEntry = {
	id: "joiner-id",
	publicKey: "joinerPub",
	label: "Joiner",
	addedAt: 0,
	hlc: { wall: 1000, counter: 0, node: "joiner-id" },
};

async function invite(admission?: InviteAdmission) {
	await startEnrollInvite({
		relayUrl: "wss://relay.invalid",
		groupKeyB64: "k",
		psk: "psk",
		roster: { devices: [], revoked: [] },
		entries: { entries: [], tombstones: [] },
		admission,
	});
}

describe("the inviter's judge of a joiner", () => {
	beforeEach(() => {
		h.enrollOpts = null;
	});

	it("refuses a joiner too old to prove the password", async () => {
		await invite({ password: "hunter2", saltB64: "SALT", ownKey: "K" });
		expect(await h.enrollOpts?.judge?.(JOINER, undefined)).toEqual({ refused: "outdated" });
	});

	it("hands pairing the admission it was given", async () => {
		const admission = { password: "hunter2", saltB64: "SALT", ownKey: "K" };
		await invite(admission);
		expect(h.enrollOpts?.admission).toEqual(admission);
	});

	it("isn't offered without the material to judge with", async () => {
		await invite();
		expect(h.enrollOpts?.judge).toBeUndefined();
	});
});

describe("locking with an invite open", () => {
	const SAS = { digits: "123456", emoji: [1, 2, 3, 4, 5, 6] };
	const lock = () => h.onLockChange?.(true);
	const latest = () => h.sessions.at(-1);

	beforeAll(() => {
		endInviteOnLock();
	});

	it("ends an invite still waiting for a device", async () => {
		await invite();
		lock();
		expect(latest()).toEqual({ role: "inviter", stopped: 1 });
	});

	it("refuses a device waiting on the approval prompt, and lets it hear so", async () => {
		await invite();
		const answer = h.enrollOpts?.approve?.(SAS, "Laptop");
		lock();
		expect(await answer).toBe(false);
		expect(await getPendingEnrollApproval()).toBeNull();
		// The host sends the refusal and then ends the session itself. Cut off here, the other
		// device would sit on its symbols until they time out.
		expect(latest()?.stopped).toBe(0);
	});

	it("lets a vault the user approved finish sending", async () => {
		await invite();
		const answer = h.enrollOpts?.approve?.(SAS, "Laptop");
		await approveEnrollment(true);
		expect(await answer).toBe(true);
		lock();
		expect(latest()?.stopped).toBe(0);
	});

	it("leaves this device's own join running", async () => {
		await invite();
		await startEnrollJoin({
			relayUrl: "wss://relay.invalid",
			groupKeyB64: "k",
			psk: "psk",
			inviterPub: "inviterPub",
			ownEntry: JOINER,
		});
		lock();
		expect(latest()).toEqual({ role: "joiner", stopped: 0 });
	});

	it("says nothing about an invite that already expired", async () => {
		await invite();
		h.enrollOpts?.onInviteExpired?.();
		const lines: string[] = [];
		const off = onSyncStatus((line) => lines.push(line));
		lines.length = 0; // drop the replayed history
		lock();
		off();
		expect(lines).toEqual([]);
	});
});
