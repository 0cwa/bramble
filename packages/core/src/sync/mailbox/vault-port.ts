// How the mailbox engine reads and merges the vault. Merging goes through applyRemotePayload, the
// same path P2P uses; what it refuses is quarantined here, and a merge that cannot run (the vault
// locked or switched) answers null so the engine retries rather than acknowledging.
//
// Merges collect until `flush` writes them in one write. A device catching up on a backlog would
// otherwise write, and so redraw every open window, once per message: a run of color changes made
// elsewhere played back one after another.

import {
	appendQuarantine,
	type QuarantinedMessage,
	type QuarantineStore,
} from "../../vault/quarantine";
import type { EncryptedEntry } from "../../vault-format";
import { applyRemotePayload, type VaultSyncPort } from "../apply-remote";
import type { EntriesPayload } from "../entries-payload";
import { decodeRoster, encodeRoster, mergeRemoteRoster, type RosterPayload } from "../roster";

export interface MailboxEnvelope {
	entries: EntriesPayload;
	roster: RosterPayload;
	/** Local only: signing keys of devices waiting to be checked (see sync/admission-store.ts). */
	waiting?: string[];
}

export interface MailboxApplied {
	setAside: boolean;
	refused: EncryptedEntry[];
}

export interface MailboxVaultPort {
	readLocal(): Promise<MailboxEnvelope>;
	/** The roster after merging `remote`'s verified entries, not written. */
	previewRoster(remote: RosterPayload): Promise<RosterPayload>;
	/**
	 * Merge, quarantining refused entries; the entries wait for `flush`, the roster is written now.
	 * `null`: the merge did not run (locked, or another vault is active): retry later, never
	 * acknowledge.
	 */
	apply(remote: MailboxEnvelope): Promise<MailboxApplied | null>;
	/**
	 * Write what `apply` merged since the last flush, in one write. False: the vault is no longer
	 * current and nothing was written, so none of it may be acknowledged.
	 */
	flush(): Promise<boolean>;
	quarantine(add: { messages: Omit<QuarantinedMessage, "quarantinedAt">[] }): Promise<void>;
	/** False once the vault this port was built for is no longer the one unlocked. */
	current(): boolean;
}

export function createMailboxVaultPort(deps: {
	sync: VaultSyncPort;
	rejected: Set<string>;
	readEntries(): Promise<EntriesPayload>;
	readRoster(): Promise<RosterPayload>;
	/** Signing keys of the devices this vault has waiting to be checked. */
	readWaiting?(): Promise<string[]>;
	writeRoster(roster: RosterPayload): Promise<void>;
	/** verifyRosterEnvelope bound to this host's roster_verify; null when unparsable. Only with
	 * `keepWaiting` does the host keep the devices it found waiting: a preview's sender may be refused. */
	verifyRoster(rosterJson: string, keepWaiting: boolean): Promise<string | null>;
	quarantine: QuarantineStore;
	vaultId: string;
	/** False once the vault this port was built for is no longer the one unlocked. */
	current?(): boolean;
}): MailboxVaultPort {
	const current = () => deps.current?.() ?? true;
	const store = { storage: deps.quarantine, vaultId: deps.vaultId };
	// Read back by the next merge, so each builds on the ones before it.
	let pending: EntriesPayload | null = null;
	const collecting: VaultSyncPort = {
		...deps.sync,
		readLocal: async () => pending ?? deps.sync.readLocal(),
		writeMerged: async (merged) => {
			pending = merged;
		},
	};
	const verified = async (remote: RosterPayload, keepWaiting: boolean) => {
		const json = await deps.verifyRoster(encodeRoster(remote), keepWaiting);
		return json === null ? null : decodeRoster(json);
	};

	return {
		readLocal: async () => ({
			entries: await deps.readEntries(),
			roster: await deps.readRoster(),
			waiting: (await deps.readWaiting?.()) ?? [],
		}),
		async previewRoster(remote) {
			const local = await deps.readRoster();
			const ok = await verified(remote, false);
			return ok ? mergeRemoteRoster(local, ok) : local;
		},
		async apply(remote) {
			if (!current()) return null;
			const ok = await verified(remote.roster, true);
			if (ok) {
				const local = await deps.readRoster();
				const merged = mergeRemoteRoster(local, ok);
				if (encodeRoster(merged) !== encodeRoster(local)) await deps.writeRoster(merged);
			}
			const result = await applyRemotePayload(collecting, remote.entries, {
				rejected: deps.rejected,
			});
			if (result.refused.length > 0) await appendQuarantine(store, { entries: result.refused });
			// Switched mid-merge: an idempotent merge repeats next sync rather than being acknowledged.
			if (!current()) return null;
			return { setAside: result.setAside, refused: result.refused };
		},
		async flush() {
			const merged = pending;
			pending = null;
			if (!current()) return false;
			// Into what is stored now (writeMerged's own merge), so a save made since is kept.
			if (merged) await deps.sync.writeMerged(merged);
			return current();
		},
		quarantine: (add) => appendQuarantine(store, add),
		current,
	};
}
