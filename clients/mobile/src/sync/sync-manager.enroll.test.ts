import { type AdmissionRecord, canonicalAdmit } from "@core/sync/admission";
import type { RosterEntry } from "@core/sync/roster";
import type { InviteAdmission, JoinerVerdict } from "@core/sync/transport/enroll-judge";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
	enrollOpts: null as {
		judge?: (entry: RosterEntry, record?: AdmissionRecord) => Promise<JoinerVerdict>;
		admission?: InviteAdmission;
	} | null,
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/preferences", () => ({
	Preferences: { get: async () => ({ value: null }), set: async () => {}, remove: async () => {} },
}));
vi.mock("@core/sync/transport/enroll-host", () => ({
	startEnroll: async (_role: string, opts: typeof h.enrollOpts) => {
		h.enrollOpts = opts;
		return { stop: () => {} };
	},
}));
vi.mock("../adapters/storage", () => ({ mobileStorage: { getMeta: async () => undefined } }));
vi.mock("../adapters/crypto", () => ({ mobileCrypto: {} }));
vi.mock("../adapters/files", () => ({ mobileFiles: {} }));
vi.mock("../adapters/vault-session", () => ({
	notifyExternalChange: () => {},
	onVaultStateChange: () => () => {},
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
const { startEnrollInvite } = await import("./sync-manager");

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

	it("signs a record for a joiner too old to send one, before the flip", async () => {
		await invite({ password: "hunter2", saltB64: "SALT", ownKey: "K" });
		const verdict = await h.enrollOpts?.judge?.(JOINER, undefined);
		const devices = [{ id: JOINER.id, publicKey: JOINER.publicKey, addedAt: JOINER.addedAt }];
		expect(verdict).toEqual({
			record: { kind: "admit", key: "K", devices, sig: `sig(${canonicalAdmit(devices)})` },
		});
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
