import type { StorageAdapter } from "@core/adapters/storage";
import { syncKeyFor } from "@core/sync/sync-keys";
import { parseRegistry, removeVault, VAULT_REGISTRY_KEY } from "@core/vault/vault-registry";

// A vault being made is in exactly this state until its file is written. Boot runs before this
// window can start one, but a record this young is left for a later start all the same.
const CREATE_GRACE_MS = 5 * 60_000;

/**
 * Forget vault records with no file, no snapshot and no sync group: what a join leaves when the
 * window closes before it finishes (on Wayland, closing destroys the window and the join with it).
 * The picker offered each one, opening it led to setup, and nothing could remove it. Only the
 * record goes; nothing on disk is touched. The extension and mobile do the same.
 */
export async function forgetEmptyVaults(storage: StorageAdapter, now = Date.now()): Promise<void> {
	const reg = parseRegistry(await storage.getMeta(VAULT_REGISTRY_KEY));
	const empty = new Set<string>();
	for (const v of reg.vaults) {
		if (now - v.createdAt < CREATE_GRACE_MS) continue;
		try {
			if (await storage.hasVaultHandle(v.id)) continue;
			if ((await storage.getMeta(syncKeyFor("sync.group", v.id))) != null) continue;
			if ((await storage.readVaultBackup?.(v.id)) != null) continue;
			empty.add(v.id);
		} catch (e) {
			console.warn(`[vault] couldn't check vault ${v.id}, keeping it:`, e);
		}
	}
	if (empty.size === 0) return;
	// Read again rather than write back the survey: a vault registered meanwhile is in neither.
	let latest = parseRegistry(await storage.getMeta(VAULT_REGISTRY_KEY));
	if (!latest.vaults.some((v) => empty.has(v.id))) return;
	for (const id of empty) latest = removeVault(latest, id);
	await storage.setMeta(VAULT_REGISTRY_KEY, latest);
}
