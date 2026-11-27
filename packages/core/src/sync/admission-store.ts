// Where a device keeps its group admission state and the devices it could not check yet, per
// vault beside `sync.group`. Shared by every host, so each stores them the same way. See
// docs/p2p-sync-revocation-hardening.md, "Group admission key".

import { z } from "zod";
import type { StorageAdapter } from "../adapters/storage";
import {
	ADMISSION_STATE_KEY,
	type AdmissionRecord,
	AdmissionRecordSchema,
	type AdmissionState,
	AdmissionStateSchema,
	admits,
	trustedKeys,
	WAITING_KEY,
} from "./admission";
import { RosterEntrySchema } from "./roster";

/** How many devices may wait at once: any member can name new ones, and each costs a prompt. */
const MAX_WAITING = 8;

export const WaitingDeviceSchema = z.object({
	entry: RosterEntrySchema,
	/** Records naming it, kept to check once this device has a key. */
	records: z.array(AdmissionRecordSchema).max(4),
	at: z.number(),
});
export type WaitingDevice = z.infer<typeof WaitingDeviceSchema>;
export const WaitingListSchema = z.array(WaitingDeviceSchema);

/** Why a device still waits: this device has no key yet, its records are under a password this
 * device doesn't trust, or it came with none (added by an older build). */
export function waitingReason(
	w: WaitingDevice,
	own: string | null,
	records: AdmissionRecord[],
): "no_key" | "other_password" | "no_record" {
	if (own === null) return "no_key";
	if (w.records.length === 0) return "no_record";
	return admits(w.entry, w.records, trustedKeys(own, [...records, ...w.records]))
		? "no_record"
		: "other_password";
}

/** One entry per device, the newest of each, the newest eight. */
export function mergeWaiting(held: WaitingDevice[], added: WaitingDevice[]): WaitingDevice[] {
	const byId = new Map<string, WaitingDevice>();
	for (const w of [...held, ...added]) {
		const had = byId.get(w.entry.id);
		if (!had || w.at >= had.at) byId.set(w.entry.id, w);
	}
	return [...byId.values()].sort((a, b) => a.at - b.at).slice(-MAX_WAITING);
}

/** A vault's admission state and waiting list; `key` scopes a flat key to that vault. */
export function admissionStore(
	storage: Pick<StorageAdapter, "getMeta" | "setMeta">,
	key: (flatKey: string) => string,
) {
	const waiting = async (): Promise<WaitingDevice[]> => {
		const parsed = WaitingListSchema.safeParse(await storage.getMeta<unknown>(key(WAITING_KEY)));
		return parsed.success ? parsed.data : [];
	};
	return {
		async state(): Promise<AdmissionState | null> {
			const raw = await storage.getMeta<unknown>(key(ADMISSION_STATE_KEY));
			const parsed = AdmissionStateSchema.safeParse(raw);
			return parsed.success ? parsed.data : null;
		},
		async setState(state: AdmissionState): Promise<void> {
			await storage.setMeta(key(ADMISSION_STATE_KEY), state);
		},
		waiting,
		async setWaiting(list: WaitingDevice[]): Promise<void> {
			await storage.setMeta(key(WAITING_KEY), list);
		},
		async addWaiting(added: WaitingDevice[]): Promise<void> {
			if (added.length === 0) return;
			await storage.setMeta(key(WAITING_KEY), mergeWaiting(await waiting(), added));
		},
	};
}
export type AdmissionStore = ReturnType<typeof admissionStore>;
