/** @vitest-environment happy-dom */
import { cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SyncedSettingsAccess, SyncedSettingsContext } from "../../hooks/synced-settings";
import type { SyncedSettings } from "../../sync";
import {
	useRenameVault,
	useSetVaultColor,
	useVaultIdentitySync,
	VAULT_COLOR_KEY,
	VAULT_NAME_KEY,
} from "./useVaultName";

// The vault's name rides sync; the registry holds the copy shown while locked. These pin which
// side wins when they differ, and that nothing moves while the vault is locked.

const h = vi.hoisted(() => ({
	label: "",
	color: undefined as string | undefined,
	others: [] as { id: string; label: string; createdAt: number; color?: string }[],
	calls: [] as string[],
}));

vi.mock("../../hooks/useVaultRegistry", () => ({
	useVaultRegistry: () => ({
		activeId: "v1",
		vaults: [{ id: "v1", label: h.label, createdAt: 1, color: h.color }, ...h.others],
		rename: async (label: string) => {
			h.calls.push(`rename:${label}`);
		},
		recolor: async (color?: string) => {
			h.calls.push(`recolor:${color}`);
		},
	}),
}));

const stamp = { wall: 5, counter: 0, node: "phone" };

function access(settings: SyncedSettings | undefined, ready = true): SyncedSettingsAccess {
	return {
		settings,
		ready,
		set: async (key, value) => {
			h.calls.push(`set:${key}=${String(value)}`);
		},
	};
}

function mount(value: SyncedSettingsAccess, child: ReactNode) {
	render(<SyncedSettingsContext.Provider value={value}>{child}</SyncedSettingsContext.Provider>);
}

function Sync() {
	useVaultIdentitySync();
	return null;
}

beforeEach(() => {
	h.label = "";
	h.color = undefined;
	h.others = [];
	h.calls = [];
});
afterEach(cleanup);

describe("useVaultIdentitySync: the name", () => {
	it("adopts the name another device synced", async () => {
		h.label = "Vault on this phone";
		mount(access({ [VAULT_NAME_KEY]: { hlc: stamp, value: "Family" } }), <Sync />);
		await waitFor(() => expect(h.calls).toEqual(["rename:Family"]));
	});

	it("publishes a name given before names synced, once", async () => {
		h.label = "Work";
		mount(access(undefined), <Sync />);
		await waitFor(() => expect(h.calls).toEqual([`set:${VAULT_NAME_KEY}=Work`]));
	});

	it("leaves an unnamed vault unnamed when nothing was synced", async () => {
		mount(access(undefined), <Sync />);
		await new Promise((r) => setTimeout(r, 10));
		expect(h.calls).toEqual([]);
	});

	it("does nothing while the vault is locked", async () => {
		h.label = "Work";
		mount(access({ [VAULT_NAME_KEY]: { hlc: stamp, value: "Family" } }, false), <Sync />);
		await new Promise((r) => setTimeout(r, 10));
		expect(h.calls).toEqual([]);
	});

	it("reads a cleared name as unnamed, not as never synced", async () => {
		h.label = "Work";
		mount(access({ [VAULT_NAME_KEY]: { hlc: stamp, value: null } }), <Sync />);
		await waitFor(() => expect(h.calls).toEqual(["rename:"]));
	});

	it("stays put when the two agree", async () => {
		h.label = "Family";
		mount(access({ [VAULT_NAME_KEY]: { hlc: stamp, value: "Family" } }), <Sync />);
		await new Promise((r) => setTimeout(r, 10));
		expect(h.calls).toEqual([]);
	});
});

describe("useVaultIdentitySync: the colour", () => {
	const named = (value: unknown) => ({ [VAULT_COLOR_KEY]: { hlc: stamp, value } });

	it("adopts the colour another device synced", async () => {
		mount(access(named("sky")), <Sync />);
		await waitFor(() => expect(h.calls).toEqual(["recolor:sky"]));
	});

	it("gives the only vault on the device no colour", async () => {
		mount(access({}), <Sync />);
		await new Promise((r) => setTimeout(r, 10));
		expect(h.calls).toEqual([]);
	});

	it("once there is a second vault, picks the first colour the others don't use", async () => {
		h.others = [{ id: "v2", label: "", createdAt: 2, color: "berry" }];
		mount(access({}), <Sync />);
		await waitFor(() => expect(h.calls).toEqual([`set:${VAULT_COLOR_KEY}=leaf`, "recolor:leaf"]));
	});

	it("publishes a colour this device already had rather than picking another", async () => {
		h.color = "rose";
		h.others = [{ id: "v2", label: "", createdAt: 2 }];
		mount(access({}), <Sync />);
		await waitFor(() => expect(h.calls).toEqual([`set:${VAULT_COLOR_KEY}=rose`, "recolor:rose"]));
	});

	it("reads a malformed colour as none, and doesn't pick one over it", async () => {
		h.color = "sky";
		h.others = [{ id: "v2", label: "", createdAt: 2 }];
		mount(access(named("pink")), <Sync />);
		await waitFor(() => expect(h.calls).toEqual(["recolor:undefined"]));
	});

	it("does nothing while the vault is locked", async () => {
		h.others = [{ id: "v2", label: "", createdAt: 2 }];
		mount(access(named("sky"), false), <Sync />);
		await new Promise((r) => setTimeout(r, 10));
		expect(h.calls).toEqual([]);
	});
});

describe("useSetVaultColor", () => {
	it("writes the synced colour before the registry", async () => {
		let set: ((c: "teal") => Promise<void>) | undefined;
		function Grab() {
			set = useSetVaultColor();
			return null;
		}
		mount(access({}), <Grab />);
		await set?.("teal");
		expect(h.calls).toEqual([`set:${VAULT_COLOR_KEY}=teal`, "recolor:teal"]);
	});
});

describe("useRenameVault", () => {
	it("writes the synced name before the registry, so the sync can't put the old one back", async () => {
		let rename: ((name: string) => Promise<void>) | undefined;
		function Grab() {
			rename = useRenameVault();
			return null;
		}
		mount(access({}), <Grab />);
		await rename?.("Household");
		expect(h.calls).toEqual([`set:${VAULT_NAME_KEY}=Household`, "rename:Household"]);
	});
});
