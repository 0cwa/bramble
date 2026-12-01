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
	admittedDevice,
	keepRecords,
	named,
	trustedKeys,
	unionRecords,
	WAITING_KEY,
} from "./admission";
import { SIG_KEY_RE } from "./mailbox/protocol";
import {
	activeDevices,
	carriesRevokedKey,
	mayEnroll,
	mergeRemoteRoster,
	type RosterEntry,
	RosterEntrySchema,
	type RosterPayload,
	sharesKey,
} from "./roster";
import { eachValid } from "./roster-limits";

/** How many devices may wait at once: any member can name new ones, and each costs a prompt. */
const MAX_WAITING = 8;
/** How many records naming it a waiting device keeps. */
const WAITING_RECORDS = 4;
/** How long a device waits before it is forgotten; a roster that still names it brings it back. */
const WAITING_MS = 30 * 86_400_000;
/** The longest waiting device name shown. */
const NAME_CHARS = 32;

export const WaitingDeviceSchema = z.object({
	entry: RosterEntrySchema,
	/** Records naming it, kept to check once this device has a key. */
	records: z.array(AdmissionRecordSchema).max(WAITING_RECORDS),
	at: z.number(),
	/** It introduced itself, and no member's roster has named it: only the user lets it in. */
	introduced: z.literal(true).optional(),
});
export type WaitingDevice = z.infer<typeof WaitingDeviceSchema>;
/** One that doesn't parse is dropped on its own, keeping the rest of the list. */
export const WaitingListSchema = eachValid(WaitingDeviceSchema);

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
		(w) =>
			!gone.has(w.entry.id) &&
			!keys.has(w.entry.publicKey) &&
			!shutOut(w, roster) &&
			now - w.at < WAITING_MS,
	);
}

/** A device that introduced itself and can't be let in by a tap any more: the group removed its key,
 * or a member holds that key already. Only a member's roster brings a removed key back. */
function shutOut(w: WaitingDevice, roster: RosterPayload): boolean {
	return (
		w.introduced === true &&
		(carriesRevokedKey(roster, w.entry) || activeDevices(roster).some((d) => sharesKey(d, w.entry)))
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

/** The waiting devices' signing keys a mailbox may list: canonical ones only, as the roster's, and
 * none that only introduced itself, which would otherwise get in through the mailbox unasked. */
export function waitingSigKeys(list: WaitingDevice[]): string[] {
	return [
		...new Set(
			list.flatMap((w) =>
				!w.introduced && w.entry.sigKey && SIG_KEY_RE.test(w.entry.sigKey) ? [w.entry.sigKey] : [],
			),
		),
	];
}

/** The device the vault list's card names, the newest that applies: while this device has no key,
 * any still waiting, since the master password is what lets it in; with a key, one that introduced
 * itself and a record this device trusts names, which the user lets in. */
export function cardDevice(
	list: WaitingDevice[],
	roster: RosterPayload,
	state: AdmissionState | null,
): WaitingDevice | null {
	const live = liveWaiting(list, roster).filter(
		(w) => state === null || waitingReason(w, state.key, roster.records ?? []) === "ready",
	);
	return live.reduce<WaitingDevice | null>(
		(newest, w) => (newest && newest.at > w.at ? newest : w),
		null,
	);
}

/** Whether two entries are one device: the id and keys a record names. */
const sameDevice = (a: RosterEntry, b: RosterEntry) =>
	JSON.stringify(admittedDevice(a)) === JSON.stringify(admittedDevice(b));

/**
 * One entry per device: kept from when it was first seen, with the entry and records it sent last.
 * The eight seen first are kept, so later ones can't push a waiting device out, and one that has
 * waited thirty days is forgotten. A device's word about itself never replaces what a member's
 * roster said of that id, nor another claim to it, and devices a member named are kept ahead of
 * ones that only introduced themselves, which anyone holding the group key can be.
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
		else if (!w.introduced || (had.introduced && had.entry.publicKey === w.entry.publicKey))
			byId.set(w.entry.id, {
				entry: w.entry,
				records: w.records.length > 0 ? w.records : had.records,
				at: Math.min(had.at, w.at),
				...(w.introduced ? { introduced: true as const } : {}),
			});
		// A member's roster named it, and it introduced itself as that very device: its records,
		// checked at its hearing, let the member's word bring it in.
		else if (sameDevice(had.entry, w.entry)) {
			const its = w.records.filter((r) => named(had.entry, [r]));
			byId.set(w.entry.id, {
				...had,
				records: unionRecords(had.records, its).slice(0, WAITING_RECORDS),
			});
		}
	}
	const own = (w: WaitingDevice) => (w.introduced ? 1 : 0);
	return [...byId.values()]
		.sort((a, b) => own(a) - own(b) || a.at - b.at)
		.slice(0, MAX_WAITING)
		.sort((a, b) => a.at - b.at);
}

/**
 * Let in the waiting devices a record under a key `state` trusts names: every one a member's
 * roster brought, and of those that introduced themselves only the ones in `chosen`, which the user
 * let in. Returns the roster with them, the list without them, and who came in.
 */
export function admitWaiting(
	roster: RosterPayload,
	waiting: WaitingDevice[],
	state: AdmissionState,
	chosen: ReadonlySet<string> = new Set(),
): { roster: RosterPayload; waiting: WaitingDevice[]; letIn: WaitingDevice[] } {
	const all = unionRecords(
		roster.records ?? [],
		waiting.flatMap((w) => w.records),
	);
	const trusted = trustedKeys(state.key, all);
	const candidates = waiting.filter(
		(w) =>
			(!w.introduced || chosen.has(w.entry.id)) &&
			admits(w.entry, w.records, trusted) &&
			mayEnroll(roster, w.entry) &&
			!shutOut(w, roster),
	);
	if (candidates.length === 0) return { roster, waiting, letIn: [] };
	const records = candidates.flatMap((w) => w.records);
	// The guarded merge: a waiting entry came from another device, so a future stamp is dropped.
	const merged = mergeRemoteRoster(roster, {
		devices: candidates.map((w) => w.entry),
		revoked: [],
		records,
	});
	const kept = keepRecords(roster.records ?? [], records, merged, state);
	const { records: _all, ...rest } = merged;
	const next = kept.length > 0 ? { ...rest, records: kept } : rest;
	// Only what the merged roster holds came in: a dropped stamp keeps its device waiting.
	const held = new Set(activeDevices(next).map((d) => `${d.id} ${d.publicKey}`));
	const letIn = candidates.filter((w) => held.has(`${w.entry.id} ${w.entry.publicKey}`));
	if (letIn.length === 0) return { roster, waiting, letIn };
	return { roster: next, waiting: waiting.filter((w) => !letIn.includes(w)), letIn };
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
