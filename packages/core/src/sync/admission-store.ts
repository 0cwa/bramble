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
import { SIG_KEY_RE } from "./mailbox/protocol";
import { RosterEntrySchema, type RosterPayload } from "./roster";

/** How many devices may wait at once: any member can name new ones, and each costs a prompt. */
const MAX_WAITING = 8;
/** How long a device waits before it is forgotten; a roster that still names it brings it back. */
const WAITING_MS = 30 * 86_400_000;
/** The longest waiting device name shown. */
const NAME_CHARS = 32;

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
): "no_key" | "other_password" | "no_record" | "ready" {
	if (own === null) return "no_key";
	if (w.records.length === 0) return "no_record";
	// Admissible already: it comes in with the next roster that carries it.
	return admits(w.entry, w.records, trustedKeys(own, [...records, ...w.records]))
		? "ready"
		: "other_password";
}

/** The waiting devices the roster doesn't hold yet and hasn't removed: one admitted elsewhere, or
 * removed elsewhere, waits no longer. */
export function liveWaiting(
	list: WaitingDevice[],
	roster: RosterPayload,
	now = Date.now(),
): WaitingDevice[] {
	const gone = new Set([...roster.devices.map((d) => d.id), ...roster.revoked.map((t) => t.id)]);
	const keys = new Set(roster.devices.map((d) => d.publicKey));
	return list.filter(
		(w) => !gone.has(w.entry.id) && !keys.has(w.entry.publicKey) && now - w.at < WAITING_MS,
	);
}

/** A waiting device's name as shown: whoever added it chose it, so without control or direction
 * characters, spaces collapsed, and cut to a short length. Empty when nothing is left. */
export function waitingName(raw: string): string {
	const clean = raw
		.replace(/[\p{Cc}\p{Cf}]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	return clean.length > NAME_CHARS ? `${clean.slice(0, NAME_CHARS - 1).trimEnd()}…` : clean;
}

/** The waiting devices' signing keys a mailbox may list: canonical ones only, as the roster's. */
export function waitingSigKeys(list: WaitingDevice[]): string[] {
	return [
		...new Set(
			list.flatMap((w) =>
				w.entry.sigKey && SIG_KEY_RE.test(w.entry.sigKey) ? [w.entry.sigKey] : [],
			),
		),
	];
}

/** The device the vault list's card names: the newest still waiting, and only while this device has
 * no key, since then the master password is what lets it in. */
export function cardDevice(
	list: WaitingDevice[],
	roster: RosterPayload,
	state: AdmissionState | null,
): WaitingDevice | null {
	if (state !== null) return null;
	return liveWaiting(list, roster).at(-1) ?? null;
}

/**
 * One entry per device: kept from when it was first seen, with the entry and records it sent last.
 * The eight seen first are kept, so later ones can't push a waiting device out, and one that has
 * waited thirty days is forgotten.
 */
export function mergeWaiting(
	held: WaitingDevice[],
	added: WaitingDevice[],
	now = Date.now(),
): WaitingDevice[] {
	const byId = new Map<string, WaitingDevice>();
	for (const w of [...held, ...added]) {
		if (now - w.at >= WAITING_MS) continue;
		const had = byId.get(w.entry.id);
		if (!had) byId.set(w.entry.id, w);
		else
			byId.set(w.entry.id, {
				entry: w.entry,
				records: w.records.length > 0 ? w.records : had.records,
				at: Math.min(had.at, w.at),
			});
	}
	return [...byId.values()].sort((a, b) => a.at - b.at).slice(0, MAX_WAITING);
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
