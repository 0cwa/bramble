import { canonicalAdmit } from "@core/sync/admission";
import { decodeRoster, encodeRoster, type RosterEntry } from "@core/sync/roster";
import { introduce } from "@core/sync/transport/enroll-judge";
import { describe, expect, it, vi } from "vitest";

// Regression guard for the Firefox-inviter fix: the enroll HOST must add a freshly-joined device to
// the LOCAL roster itself (admission-signing it when it can), not lean on the popup — which on
// Firefox's event page can be gone when enrollment finishes, so the joiner gets rejected ("not in
// roster") when it reconnects for ongoing sync. See offscreen-core `addEnrolledToLocalRoster` and
// docs/multiple-vaults.md.

// Only the admission-signed path touches the wasm; stub roster_admission_sign deterministically.
vi.mock("./wasm-loader", () => ({
	loadWasm: async () => ({
		roster_admission_sign: (_password: string, _saltB64: string, message: string) =>
			`sig(${message})`,
	}),
}));

const captured = vi.hoisted(() => ({ opts: null as Record<string, unknown> | null }));
vi.mock("@core/sync/transport/enroll-host", async (importOriginal) => ({
	...(await importOriginal<typeof import("@core/sync/transport/enroll-host")>()),
	startEnroll: async (_role: string, opts: Record<string, unknown>) => {
		captured.opts = opts;
		return { stop: () => {} };
	},
}));

import { addEnrolledToLocalRoster, handleHostMessage, joinerJudgeFor } from "./offscreen-core";

const JOINER: RosterEntry = {
	id: "joiner-id",
	publicKey: "joinerPub",
	label: "Joiner",
	addedAt: 0,
	hlc: { wall: 1000, counter: 0, node: "joiner-id" },
};

function captureBridge(localRoster = "") {
	const pushed: string[] = [];
	const vaults: string[] = [];
	return {
		pushed,
		vaults,
		bridge: {
			fetchLocalPayload: async () => "",
			pushRemotePayload: async () => {},
			fetchLocalRoster: async () => localRoster,
			pushRemoteRoster: async (vaultId: string, rosterJson: string) => {
				vaults.push(vaultId);
				pushed.push(rosterJson);
			},
		},
	};
}

describe("addEnrolledToLocalRoster (host-side roster add on enroll)", () => {
	it("judges the joiner, then pushes it and its record into the roster", async () => {
		const { pushed, vaults, bridge } = captureBridge();
		const judge = joinerJudgeFor({ password: "hunter2", saltB64: "SALT", ownKey: "K" }, undefined);
		const verdict = await judge(JOINER, undefined);
		if (!("record" in verdict)) throw new Error("refused");
		await addEnrolledToLocalRoster(bridge, "vault-a", introduce(JOINER, verdict.record));
		expect(pushed).toHaveLength(1);
		const roster = decodeRoster(pushed[0]!);
		expect(roster.devices.find((d) => d.publicKey === "joinerPub")).toBeDefined();
		// Into the roster of the vault that sent the invite, whichever vault is active by now.
		expect(vaults).toEqual(["vault-a"]);
		// The record a joiner too old to send one gets: this device's key over the joiner's identity.
		const devices = [{ id: JOINER.id, publicKey: JOINER.publicKey, addedAt: JOINER.addedAt }];
		expect(roster.records).toEqual([
			{ kind: "admit", key: "K", devices, sig: `sig(${canonicalAdmit(devices)})` },
		]);
	});

	it("pushes the joiner without a record when none came with it", async () => {
		const { pushed, bridge } = captureBridge();
		await addEnrolledToLocalRoster(bridge, "vault-a", JSON.stringify(JOINER));
		expect(pushed).toHaveLength(1);
		const roster = decodeRoster(pushed[0]!);
		expect(roster.devices.find((d) => d.publicKey === "joinerPub")).toBeDefined();
		expect(roster.records).toBeUndefined();
	});

	it("swallows a malformed enrolled entry without pushing or throwing", async () => {
		const { pushed, bridge } = captureBridge();
		await expect(
			addEnrolledToLocalRoster(bridge, "vault-a", "definitely not json"),
		).resolves.toBeUndefined();
		expect(pushed).toHaveLength(0);
	});

	it("does not push a joiner that takes a member's id under another key", async () => {
		const member = { ...JOINER, publicKey: "memberPub" };
		const { pushed, bridge } = captureBridge(encodeRoster({ devices: [member], revoked: [] }));
		await addEnrolledToLocalRoster(bridge, "vault-a", JSON.stringify(JOINER));
		expect(pushed).toHaveLength(0);
	});
});

describe("an invite from the extension", () => {
	it("hands pairing the admission it was given", async () => {
		const admission = { password: "hunter2", saltB64: "SALT", ownKey: "K" };
		await handleHostMessage("SYNC_ENROLL_INVITE", {
			vaultId: "vault-a",
			relayUrl: "wss://relay.invalid",
			groupKeyB64: "k",
			psk: "psk",
			devicePrivB64: "priv",
			roster: { devices: [], revoked: [] },
			entries: { entries: [], tombstones: [] },
			admission,
		});
		expect(captured.opts?.admission).toEqual(admission);
	});
});
