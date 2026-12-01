// What a vault's row says about its sync while the vault is locked: read from its device-local
// sync metadata (the roster and the last-synced stamp), which the locked screens can reach.

import { activeDevices, RosterPayloadSchema } from "../sync/roster";

export type VaultSyncSummary =
	| { kind: "local" }
	/** `devices` counts this one; absent when the stored list can't be read. */
	| { kind: "synced"; devices?: number; at?: number };

export function vaultSyncSummary(group: unknown, lastSyncedAt: unknown): VaultSyncSummary {
	if (group == null || typeof group !== "object") return { kind: "local" };
	const at =
		typeof lastSyncedAt === "number" && Number.isFinite(lastSyncedAt) ? lastSyncedAt : undefined;
	const roster = RosterPayloadSchema.safeParse((group as { roster?: unknown }).roster);
	if (!roster.success) return { kind: "synced", ...(at !== undefined ? { at } : {}) };
	const devices = activeDevices(roster.data).length;
	// A group with no one else in it yet syncs with nothing.
	if (devices <= 1) return { kind: "local" };
	return { kind: "synced", devices, ...(at !== undefined ? { at } : {}) };
}
