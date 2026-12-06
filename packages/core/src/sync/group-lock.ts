import type { StorageAdapter } from "../adapters/storage";
import { namedLock } from "../vault/write-lock";
import { mergeRemoteRosterChange, type RosterPayload } from "./roster";

/** One writer at a time of a vault's sync group, its admission state and its waiting devices: the
 * UI, the sync host and the mailbox each read one of them and write it back, and a write made on a
 * stale read would undo another, a removal the host just merged, say. Hold it around the read and
 * the write that follows; nothing inside may take it again. */
export const withSyncGroupLock = namedLock("bramble:sync-group");

/** Merge a peer's roster into the group stored at `key`, under the lock. True when that changed
 * it; a merge that changes nothing writes nothing. */
export function mergeRosterIntoGroup(
	storage: Pick<StorageAdapter, "getMeta" | "setMeta">,
	key: string,
	remote: RosterPayload,
): Promise<boolean> {
	return withSyncGroupLock(async () => {
		const group = await storage.getMeta<{ roster: RosterPayload }>(key);
		if (!group) return false;
		const roster = mergeRemoteRosterChange(group.roster, remote);
		if (!roster) return false;
		await storage.setMeta(key, { ...group, roster });
		return true;
	});
}
