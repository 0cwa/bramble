// Continuous sync between enrolled devices, no pairing code. In the room (from the
// stored group key) two devices exchange device static pubkeys, verify each is in
// the roster, then run Noise KK (keyed by those statics) to authenticate — a relay
// isn't in the roster, so it can't complete it. Each peer then keeps its channel
// open: it broadcasts its EntriesPayload on connect, on a re-broadcast tick, and
// receives peers' payloads continuously. The local read + merge + write happen in
// the background (fetchLocalPayload / pushRemotePayload), so this stays storage-free.
// See docs/p2p-sync.md.

import { flags } from "../../flags";
import { withTimeout } from "../../util/with-timeout";
import {
	canonicalRosterEntry,
	decodeRoster,
	encodeRoster,
	type RosterEntry,
	type RosterPayload,
	splitRemoteRoster,
} from "..";
import {
	type AdmissionRecord,
	type AdmissionState,
	admits,
	keepRecords,
	named,
	recordId,
	recordMessage,
	trustedKeys,
} from "../admission";
import type { WaitingDevice } from "../admission-store";
import { outgoingPayload } from "../entries-payload";
import { isFutureStamp } from "../hlc";
import { activeDevices, carriesRevokedKey, mayEnroll, sharesKey } from "../roster";
import type { Channel } from "./channel";
import type { Awaitable } from "./handshake";
import type { PeerSession } from "./mesh";
import type { NostrWasm } from "./nostr-signer";
import {
	type AuthenticatedPeer,
	authenticatePeer,
	currentRoster,
	inRoster,
	type RosterHandshakeWasm,
} from "./peer-auth";
import { type MeshSession, type PeerSource, startMeshSession } from "./peer-session";
import { recvSecure, sendSecure } from "./secure-channel";

/** Ed25519 roster-entry verification (Item A). Optional: absent on hosts not yet wired for roster
 * signing (e.g. an older mobile native-crypto shim), where verification degrades to
 * verify-if-present (pass-through). See docs/p2p-sync-revocation-hardening.md. */
interface RosterVerifyWasm {
	roster_verify?(publicB64: string, message: string, sigB64: string): Awaitable<boolean>;
}
type RosterVerify = NonNullable<RosterVerifyWasm["roster_verify"]>;

export type RosterSyncWasm = NostrWasm & RosterHandshakeWasm & RosterVerifyWasm;
type Report = (status: string) => void;

const REBROADCAST_MS = 4000;
/**
 * What an unchanged tick carries instead of the whole envelope: it keeps the peer from being
 * reaped and applies nothing, since every version skips an envelope with neither `entries` nor
 * `roster`. Over TURN the whole vault every 4 s was most of the metered traffic. See
 * docs/sync-rebroadcast.md.
 */
const HEARTBEAT = "{}";
/** What a receiver sends when a merge failed: the sender's next tick then carries everything. */
const RESEND = JSON.stringify({ resend: true });
/** The whole envelope goes out this often regardless, for a loss nobody noticed. */
const FULL_RESEND_MS = 10 * 60_000;

/** How many peers outside the roster a session hears in ten minutes: anyone holding the group key
 * can be one, and each costs a handshake and a whole envelope. */
const HEARINGS = 8;
const HEARING_WINDOW_MS = 10 * 60_000;
/** When one is heard again: soon after a hearing that kept nothing, which may have failed on the
 * way, and hours after one that kept it waiting, for records it has gained since. */
const HEARING_RETRY_MS = 10 * 60_000;
const HEARD_AGAIN_MS = 6 * 3_600_000;
/** How long such a peer has to send its envelope: a large vault takes a while over TURN. */
const HEARING_MS = 120_000;
/** The most Noise frames that envelope may span: 16 MiB. */
const HEARING_FRAMES = 512;

export interface RosterSyncOptions {
	relayUrl: string;
	iceUrl?: string;
	groupKeyB64: string;
	devicePrivB64: string;
	devicePubB64: string;
	roster: RosterPayload;
	wasm: RosterSyncWasm;
	report: Report;
	/** Read this device's current EntriesPayload (JSON) to send to peers. */
	fetchLocalPayload: () => Promise<string>;
	/** Hand a peer's EntriesPayload (JSON) to the background to merge + persist. */
	pushRemotePayload: (json: string) => Promise<void>;
	/** Read this device's roster (JSON) to gossip alongside entries, so revocations propagate. */
	fetchLocalRoster?: () => Promise<string>;
	/** Merge a peer's roster (JSON) into the local one + persist. */
	pushRemoteRoster?: (json: string) => Promise<void>;
	/** This device's group admission state, null when it has no key yet. */
	fetchAdmission?: () => Promise<AdmissionState | null>;
	/** New devices this one could not let in yet (JSON `WaitingDevice[]`), to keep. */
	pushWaiting?: (json: string) => Promise<void>;
	/** Take peers from here rather than the relay mesh. See PeerSource. */
	peerSource?: PeerSource;
	/** Relay only: a device to leave to the local link. Ignored with a peerSource. */
	skipPeer?: (peerPub: string) => boolean;
	/** A peer passed roster-auth: its device key, and the key the session is named by. */
	onAuthenticated?: (peerPub: string, remote: string) => void;
}

/** What a peer broadcast carries: entries and the roster when it changed, nothing on a heartbeat,
 * and `resend` from a receiver asking for everything again. */
interface SyncEnvelope {
	entries?: string;
	roster?: string;
	resend?: boolean;
}

async function localEnvelope(opts: RosterSyncOptions): Promise<string> {
	const entries = outgoingPayload(await opts.fetchLocalPayload());
	const roster = opts.fetchLocalRoster ? await opts.fetchLocalRoster() : undefined;
	return JSON.stringify({ entries, roster } satisfies SyncEnvelope);
}

/** Merge what a peer sent. True when it asked for the whole envelope again. Rejects when a merge
 * fails, so the receive loop can ask for it again: nothing else will resend it. */
async function applyEnvelope(
	opts: RosterSyncOptions,
	json: string,
	local: RosterPayload,
): Promise<boolean> {
	let env: SyncEnvelope;
	try {
		env = JSON.parse(json) as SyncEnvelope;
	} catch {
		return false;
	}
	if (env.resend === true) return true;
	if (env.roster && opts.pushRemoteRoster) await applyRoster(opts, env.roster, local);
	if (env.entries) await opts.pushRemotePayload(env.entries);
	return false;
}

/** Merge a peer's roster, and keep the new devices this device could not let in yet. */
async function applyRoster(
	opts: RosterSyncOptions,
	rosterJson: string,
	local: RosterPayload,
): Promise<void> {
	const judged = await judgeRosterEnvelope(opts, rosterJson, local);
	if (judged === null) return;
	await opts.pushRemoteRoster?.(judged.roster);
	if (judged.waiting.length > 0) await opts.pushWaiting?.(JSON.stringify(judged.waiting));
}

/** What judging a peer's roster yields: what to merge, and new devices to keep for later. */
export interface RosterJudgement {
	roster: string;
	waiting: WaitingDevice[];
}

/** How many records naming it a waiting device keeps. */
const WAITING_RECORDS = 4;

/** How many record signature results each crypto host remembers. */
const VERDICTS_KEPT = 4096;

/** How many new record signatures one roster may cost; the rest wait for a later roster. */
const CHECKS_PER_ROSTER = 256;

/** Signature results per crypto host, so a record that keeps arriving (one this device doesn't
 * keep, or a forged one) is checked once rather than on every roster. */
const verdicts = new WeakMap<object, Map<string, boolean>>();

function verdictsFor(wasm: object): Map<string, boolean> {
	let known = verdicts.get(wasm);
	if (!known) {
		known = new Map();
		verdicts.set(wasm, known);
	}
	return known;
}

/** A signature check where a verification error is a failed signature: fail closed. */
async function checks(verify: RosterVerify, key: string, message: string, sig: string) {
	try {
		return Boolean(await verify(key, message, sig));
	} catch {
		return false;
	}
}

/** The records in `incoming` this device doesn't hold whose signatures check out. Records already
 * stored were judged when they arrived, and each signature is checked once; a check that throws is
 * a failure this time and isn't remembered. */
async function validRecords(
	wasm: object,
	verify: RosterVerify,
	incoming: AdmissionRecord[],
	held: AdmissionRecord[],
): Promise<AdmissionRecord[]> {
	const heldIds = new Set(held.map(recordId));
	const known = verdictsFor(wasm);
	const valid: AdmissionRecord[] = [];
	let checked = 0;
	for (const record of incoming) {
		if (heldIds.has(recordId(record))) continue;
		const { key, message } = recordMessage(record);
		const id = JSON.stringify([key, message, record.sig]);
		let ok = known.get(id);
		if (ok === undefined) {
			if (++checked > CHECKS_PER_ROSTER) continue;
			try {
				ok = Boolean(await verify(key, message, record.sig));
				if (known.size >= VERDICTS_KEPT) known.delete(known.keys().next().value as string);
				known.set(id, ok);
			} catch {
				ok = false;
			}
		}
		if (ok) valid.push(record);
	}
	return valid;
}

/** The records a waiting `entry` keeps: those naming it, under keys this device trusts first, then
 * keys its own records already use, so junk under keys made up for the purpose can't crowd the real
 * one out. */
function recordsFor(
	entry: RosterEntry,
	records: AdmissionRecord[],
	held: AdmissionRecord[],
	trusted: ReadonlySet<string>,
): AdmissionRecord[] {
	const heldKeys = new Set(held.flatMap((r) => (r.kind === "admit" ? [r.key] : [r.from, r.to])));
	const keyOf = (r: AdmissionRecord) => (r.kind === "admit" ? r.key : r.from);
	const rank = (r: AdmissionRecord) =>
		(trusted.has(keyOf(r)) ? 2 : 0) + (heldKeys.has(keyOf(r)) ? 1 : 0);
	return records
		.filter((r) => named(entry, [r]))
		.sort((a, b) => rank(b) - rank(a))
		.slice(0, WAITING_RECORDS);
}

/**
 * Judge a gossiped roster before it is merged. Drops entries that fail Ed25519 verification or
 * violate the TOFU id->key binding (Item A), drops records whose signature fails, and gates brand-new
 * devices on a record under a key this device trusts (docs/p2p-sync-revocation-hardening.md, "Group
 * admission key"). A new device that isn't admitted is let in until admission is required, and then
 * waits. Without `roster_verify` the roster passes unchecked until either flag is on, then it is
 * refused. Null when the roster can't be parsed or is refused.
 */
export async function judgeRosterEnvelope(
	opts: Pick<RosterSyncOptions, "roster" | "fetchLocalRoster" | "wasm" | "fetchAdmission">,
	rosterJson: string,
	local?: RosterPayload,
	require: { signatures?: boolean; admission?: boolean } = {
		signatures: flags.rosterRequireSignatures,
		admission: flags.rosterRequireAdmission,
	},
): Promise<RosterJudgement | null> {
	let remote: RosterPayload;
	try {
		remote = decodeRoster(rosterJson);
	} catch {
		return null;
	}
	const rosterVerify = opts.wasm.roster_verify;
	if (!rosterVerify) {
		return require.signatures || require.admission ? null : { roster: rosterJson, waiting: [] };
	}
	const current = local ?? (await currentRoster(opts));
	const valid = new Set<RosterEntry>(); // valid self-signature (keyed by object identity)
	for (const entry of remote.devices) {
		if (
			entry.sigKey &&
			entry.sig &&
			(await checks(rosterVerify, entry.sigKey, canonicalRosterEntry(entry), entry.sig))
		)
			valid.add(entry);
	}
	const held = current.records ?? [];
	const arriving = await validRecords(opts.wasm, rosterVerify, remote.records ?? [], held);
	const records = [...held, ...arriving];
	const state = (await opts.fetchAdmission?.()) ?? null;
	const trusted = trustedKeys(state?.key ?? null, records);
	const { roster, waiting } = splitRemoteRoster(
		current,
		{ ...remote, records: [] },
		(entry) => valid.has(entry),
		(entry) => admits(entry, records, trusted),
		require,
	);
	const devices = [...current.devices, ...roster.devices];
	const revokedKeys = [...(current.revokedKeys ?? []), ...(remote.revokedKeys ?? [])];
	const kept = keepRecords(held, arriving, { devices, revokedKeys }, state);
	// A device on a revoked key lives only while a kept record names it. One this device keeps no
	// record for (a re-added device, admitted under a key this device doesn't trust or by an older
	// version) waits where it can be seen, let in or removed, instead of vanishing at the merge.
	const revoked: RosterPayload = { ...current, revokedKeys };
	const tombstoned = new Set([...current.revoked, ...remote.revoked].map((t) => t.id));
	const waitingIds = new Set(waiting.map((e) => e.id));
	const stranded = [...new Map(devices.map((d) => [d.id, d])).values()].filter(
		(d) =>
			!tombstoned.has(d.id) &&
			!waitingIds.has(d.id) &&
			carriesRevokedKey(revoked, d) &&
			!named(d, kept),
	);
	const { records: _unjudged, ...rest } = roster;
	const at = Date.now();
	return {
		roster: encodeRoster(kept.length > 0 ? { ...rest, records: kept } : rest),
		waiting: [...waiting, ...stranded].map((entry) => ({
			entry,
			records: recordsFor(entry, records, held, trusted),
			at,
		})),
	};
}

/**
 * Judge a peer this device's roster doesn't hold by the roster it sent: its own entry, signed by it,
 * and the records naming that entry. Nothing else there counts, so it can't remove a device or vouch
 * for another, and nothing is merged: it waits until the user lets it in. Null when its entry
 * doesn't check out, or is one this device removed. See docs/p2p-sync-revocation-hardening.md, "A
 * device the roster doesn't hold".
 */
export async function judgeIntroduction(
	opts: Pick<RosterSyncOptions, "roster" | "fetchLocalRoster" | "wasm" | "fetchAdmission">,
	rosterJson: string,
	peerPub: string,
	now = Date.now(),
): Promise<WaitingDevice | null> {
	const rosterVerify = opts.wasm.roster_verify;
	if (!rosterVerify) return null;
	let remote: RosterPayload;
	try {
		remote = decodeRoster(rosterJson);
	} catch {
		return null;
	}
	const own = remote.devices.filter((d) => d.publicKey === peerPub);
	const entry = own.length === 1 ? own[0] : undefined;
	if (!entry?.sigKey || !entry.sig || isFutureStamp(entry.hlc, now)) return null;
	const local = await currentRoster(opts);
	if (
		!mayEnroll(local, entry) ||
		carriesRevokedKey(local, entry) ||
		activeDevices(local).some((d) => sharesKey(d, entry)) ||
		!(await checks(rosterVerify, entry.sigKey, canonicalRosterEntry(entry), entry.sig))
	)
		return null;
	const held = local.records ?? [];
	const naming = (remote.records ?? []).filter((r) => named(entry, [r]));
	const records = [...held, ...(await validRecords(opts.wasm, rosterVerify, naming, held))];
	const state = (await opts.fetchAdmission?.()) ?? null;
	const trusted = trustedKeys(state?.key ?? null, records);
	return { entry, records: recordsFor(entry, records, held, trusted), at: now, introduced: true };
}

/** `judgeRosterEnvelope`, just the roster to merge: what a host checks a roster with. */
export async function verifyRosterEnvelope(
	opts: Pick<RosterSyncOptions, "roster" | "fetchLocalRoster" | "wasm" | "fetchAdmission">,
	rosterJson: string,
	local?: RosterPayload,
): Promise<string | null> {
	return (await judgeRosterEnvelope(opts, rosterJson, local))?.roster ?? null;
}

interface AuthedPeer {
	channel: Channel;
	sessionId: number;
	/** Wall-clock of the last received envelope; drives stale reaping. */
	lastSeen: number;
	/** Reap: stop the receive loop and tear down the transport. */
	close: () => void;
	/** Send one message once the last is out: two at once would interleave their Noise frames. */
	send: (json: string) => Promise<void>;
	/** The last whole envelope this peer was sent; null sends the whole one next tick. */
	lastSent: string | null;
	/** When it was sent, for FULL_RESEND_MS. */
	lastFullAt: number;
}

/** What the reapers need of a peer. */
type Reapable = Pick<AuthedPeer, "lastSeen" | "close">;

// Relay-forward has no connection-liveness signal, so a peer that went away (e.g. a
// Firefox device that suspended and restarted with a fresh identity) would linger in the
// map and be broadcast to forever. Healthy peers re-broadcast every REBROADCAST_MS, so
// treat one silent for several ticks as gone.
const STALE_MS = 5 * REBROADCAST_MS;

interface Hearings {
	/** Whether to hear this peer outside the roster now, never one on a key the group removed. */
	mayHear(peerPub: string, roster: RosterPayload): boolean;
	/** How its hearing went. */
	heard(peerPub: string, kept: boolean): void;
}

/** Which peers outside the roster a session hears, and when again: a few in any ten minutes, and none
 * on a host that couldn't keep one waiting or check it. */
function hearings(opts: RosterSyncOptions): Hearings {
	if (!opts.pushWaiting || !opts.wasm.roster_verify) {
		return { mayHear: () => false, heard: () => {} };
	}
	const next = new Map<string, number>();
	const recent: number[] = [];
	return {
		mayHear(peerPub, roster) {
			const now = Date.now();
			while (recent.length > 0 && now - (recent[0] as number) >= HEARING_WINDOW_MS) recent.shift();
			if ((next.get(peerPub) ?? 0) > now || recent.length >= HEARINGS) return false;
			if (roster.revokedKeys?.includes(peerPub)) return false;
			for (const [key, at] of next) if (at <= now) next.delete(key);
			next.set(peerPub, now + HEARING_RETRY_MS);
			recent.push(now);
			return true;
		},
		heard(peerPub, kept) {
			if (kept) next.set(peerPub, Date.now() + HEARD_AGAIN_MS);
		},
	};
}

export async function startRosterSync(opts: RosterSyncOptions): Promise<MeshSession> {
	const peers = new Map<string, AuthedPeer>();
	const strangers = hearings(opts);
	let timer: ReturnType<typeof setInterval> | undefined;
	const session = await startMeshSession({
		relayUrl: opts.relayUrl,
		iceUrl: opts.iceUrl,
		groupKeyB64: opts.groupKeyB64,
		roomLabel: "bramble/sync",
		wasm: opts.wasm,
		report: opts.report,
		epochRooms: true, // rotate the (long-lived, high-traffic) sync room per epoch
		peerSource: opts.peerSource,
		onPeer: (peer) => syncPeer(opts, peer, peers, strangers),
		onStop: () => {
			if (timer) clearInterval(timer);
			for (const peer of peers.values()) peer.close();
			peers.clear();
		},
	});
	timer = setInterval(() => {
		reapStale(opts, peers);
		void broadcast(opts, peers);
	}, REBROADCAST_MS);
	opts.report("syncing — listening for peers…");
	// broadcastNow lets the host push a local edit the instant it lands (see SYNC_BROADCAST_NOW)
	// instead of waiting up to REBROADCAST_MS — important where the host suspends between ticks.
	return { ...session, broadcastNow: () => broadcast(opts, peers) };
}

/** Drop (and tear down) peers no longer active in `roster` — a device revoked mid-session.
 * Closing the peer also breaks its receive loop, so a revoked device loses access in both
 * directions without waiting for a relock. Exported for tests. */
export function reapRevoked(
	opts: Pick<RosterSyncOptions, "report">,
	peers: Map<string, Reapable>,
	roster: RosterPayload,
): void {
	for (const [pub, peer] of peers) {
		if (!inRoster(roster, pub)) {
			opts.report(`peer ${pub.slice(0, 8)} revoked — disconnecting`);
			peer.close();
			peers.delete(pub);
		}
	}
}

/** Send every authenticated peer our envelope if it changed since it last got one, and a
 * heartbeat if not (closed channels no-op). */
async function broadcast(opts: RosterSyncOptions, peers: Map<string, AuthedPeer>): Promise<void> {
	if (peers.size === 0) return;
	// Enforce revocation on the live session before sending: a device revoked since the session
	// started must stop receiving our vault now, not at the next lock/unlock.
	reapRevoked(opts, peers, await currentRoster(opts));
	if (peers.size === 0) return;
	// Built every tick, as before: comparing is what notices an edit on a host that doesn't push
	// one (desktop, mobile) and a merge that changed the vault for the other peers.
	const envelope = await localEnvelope(opts);
	const now = Date.now();
	for (const peer of peers.values()) {
		const whole = peer.lastSent !== envelope || now - peer.lastFullAt >= FULL_RESEND_MS;
		if (whole) {
			peer.lastSent = envelope;
			peer.lastFullAt = now;
		}
		await peer.send(whole ? envelope : HEARTBEAT);
	}
}

/** Drop peers that have gone silent past STALE_MS (see AuthedPeer). Exported for tests. */
export function reapStale(
	opts: Pick<RosterSyncOptions, "report">,
	peers: Map<string, Reapable>,
	now: number = Date.now(),
): void {
	for (const [pub, peer] of peers) {
		if (now - peer.lastSeen > STALE_MS) {
			opts.report(`peer ${pub.slice(0, 8)} idle — dropping`);
			peer.close();
			peers.delete(pub);
		}
	}
}

/** The roster in a sync envelope, if it carries one. */
function rosterIn(json: string): string | undefined {
	try {
		const env = JSON.parse(json) as SyncEnvelope;
		return typeof env.roster === "string" ? env.roster : undefined;
	} catch {
		return undefined;
	}
}

/**
 * A peer the roster doesn't hold, heard out: every version sends its whole envelope first, so read
 * its roster from that (its entries are never applied) and keep it waiting if its own entry checks
 * out. It is sent nothing, and closed either way.
 */
async function hear(
	opts: RosterSyncOptions,
	peer: PeerSession,
	{ peerPub, sessionId }: AuthenticatedPeer,
	strangers: Hearings,
): Promise<void> {
	const recv = () => peer.channel.recv();
	const firstRoster = async () => {
		for (let n = 0; n < 3; n++) {
			const json = await recvSecure(recv, opts.wasm, sessionId, HEARING_FRAMES);
			if (json === null) return null;
			const roster = rosterIn(json);
			if (roster !== undefined) return roster;
		}
		return null;
	};
	let waits = false;
	try {
		const roster = await withTimeout(firstRoster(), HEARING_MS, "introduction");
		const heard = roster === null ? null : await judgeIntroduction(opts, roster, peerPub);
		if (heard) {
			await opts.pushWaiting?.(JSON.stringify([heard]));
			waits = true;
		}
	} catch {
		// Nothing usable arrived: refused like any other stranger.
	} finally {
		peer.close();
	}
	strangers.heard(peerPub, waits);
	const short = peerPub.slice(0, 8);
	opts.report(
		waits ? `⚠ ${short} not in roster, waiting to be let in` : `⚠ ${short} not in roster, ignoring`,
	);
}

async function syncPeer(
	opts: RosterSyncOptions,
	peer: PeerSession,
	peers: Map<string, AuthedPeer>,
	strangers: Hearings,
): Promise<void> {
	const { channel } = peer;
	const { wasm } = opts;
	const authed = await authenticatePeer(
		{
			...(opts.peerSource ? { ...opts, skipPeer: undefined } : opts),
			hearUnknown: strangers.mayHear,
		},
		peer,
	);
	if (!authed) return;
	if (!authed.member) return hear(opts, peer, authed, strangers);
	const { peerPub } = authed;
	opts.onAuthenticated?.(peerPub, peer.remotePubkey);
	const sess = { sessionId: authed.sessionId };
	let wakeAbort: (() => void) | null = null;
	const aborted = new Promise<null>((resolve) => {
		wakeAbort = () => resolve(null);
	});
	let sendTail: Promise<void> = Promise.resolve();
	const entry: AuthedPeer = {
		channel,
		sessionId: sess.sessionId,
		lastSeen: Date.now(),
		close: () => {
			wakeAbort?.();
			peer.close();
		},
		send: (json) => {
			const run = sendTail.then(() => sendSecure(channel, wasm, sess.sessionId, json));
			sendTail = run.catch(() => {});
			return run;
		},
		lastSent: null,
		lastFullAt: 0,
	};
	peers.set(peerPub, entry);
	peer.onGone?.(() => {
		if (peers.get(peerPub) === entry) peers.delete(peerPub);
		entry.close();
	});
	opts.report(`synced with ${peerPub.slice(0, 8)} ✅`);

	const first = await localEnvelope(opts);
	entry.lastSent = first;
	entry.lastFullAt = Date.now();
	await entry.send(first);
	// Race each frame's (unbounded) receive against reaping, so a dropped peer's loop exits
	// instead of leaking a pending recv() forever (relay channels have no close event).
	const recvFrame = () => Promise.race([channel.recv(), aborted]);
	for (;;) {
		// recvSecure reassembles an envelope that spans multiple Noise frames (large vault).
		const envelope = await recvSecure(recvFrame, wasm, sess.sessionId);
		if (envelope === null) break;
		entry.lastSeen = Date.now();
		// Refuse inbound from a peer revoked since the handshake: don't apply its data.
		const roster = await currentRoster(opts);
		if (!inRoster(roster, peerPub)) {
			entry.close();
			peers.delete(peerPub);
			break;
		}
		try {
			// Asked for everything again: the next tick sends the whole envelope.
			if (await applyEnvelope(opts, envelope, roster)) entry.lastSent = null;
		} catch (e) {
			// The sender won't send this again unless asked, so ask, and keep the session.
			opts.report(`merge from ${peerPub.slice(0, 8)} failed, asking again: ${String(e)}`);
			await entry.send(RESEND).catch(() => {});
		}
		// The envelope may have gossiped a revocation of another peer; drop it now rather than
		// waiting for the next re-broadcast tick, so a revocation propagates across the mesh at once.
		// Fresh read, not the copy above: the merge can outlast an enrollment finishing elsewhere,
		// and reaping against the pre-merge copy would close the joiner as if it were revoked.
		reapRevoked(opts, peers, await currentRoster(opts));
	}
}
