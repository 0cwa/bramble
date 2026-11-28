// Judging a joiner before the vault is sent (docs/p2p-sync-revocation-hardening.md, "Group
// admission key"). The joiner's introduction carries a record it signed with the group's admission
// key, which only someone who typed the master password can derive, so the inviter can refuse a
// joiner that doesn't know the password before asking anyone to confirm anything.

import { flags } from "../../flags";
import {
	type AdmissionRecord,
	AdmissionRecordSchema,
	admittedDevice,
	canonicalAdmit,
	named,
	recordMessage,
	trustedKeys,
} from "../admission";
import { type RosterEntry, RosterEntrySchema, type RosterPayload } from "../roster";

/** What an inviter hands its host to judge a joiner: the typed master password, the group's
 * admission salt, and the key they derive. Held only for one invite. */
export interface InviteAdmission {
	password: string;
	saltB64: string;
	ownKey: string;
}

/** Let the joiner in with this record, or refuse it: a password that doesn't match, or a joiner too
 * old to prove one once proof is required. */
export type JoinerVerdict = { record: AdmissionRecord } | { refused: "password" | "outdated" };

/** A joiner's introduction: its roster entry, with its record or its first exchange message
 * alongside. An inviter that predates either parses the entry and drops the rest. */
export function introduce(entry: RosterEntry, record?: AdmissionRecord, pake?: string): string {
	return JSON.stringify({ ...entry, ...(record ? { record } : {}), ...(pake ? { pake } : {}) });
}

/** A joiner's introduction, or null when it isn't one. */
export function parseIntroduction(
	json: string,
): { entry: RosterEntry; record?: AdmissionRecord; pake?: string } | null {
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return null;
	}
	const entry = RosterEntrySchema.safeParse(raw);
	if (!entry.success) return null;
	const { record: rawRecord, pake } = raw as { record?: unknown; pake?: unknown };
	const record = AdmissionRecordSchema.safeParse(rawRecord);
	return {
		entry: entry.data,
		...(record.success ? { record: record.data } : {}),
		...(typeof pake === "string" && pake.length > 0 ? { pake } : {}),
	};
}

/**
 * The inviter's judge. A record counts when its signature holds, a key this device trusts signed it,
 * and it names the joiner. A joiner that sent none (an older build) is signed for by this device,
 * until admission is required.
 */
export function joinerJudge(
	crypto: {
		verify(key: string, message: string, sig: string): Promise<boolean>;
		sign(message: string): Promise<string>;
	},
	ctx: { ownKey: string; records: AdmissionRecord[]; required: boolean },
): (entry: RosterEntry, record: AdmissionRecord | undefined) => Promise<JoinerVerdict> {
	return async (entry, record) => {
		if (record) {
			const trusted = trustedKeys(ctx.ownKey, ctx.records);
			if (record.kind !== "admit" || !trusted.has(record.key) || !named(entry, [record])) {
				return { refused: "password" };
			}
			const { key, message } = recordMessage(record);
			const holds = await crypto.verify(key, message, record.sig).catch(() => false);
			return holds ? { record } : { refused: "password" };
		}
		if (ctx.required) return { refused: "outdated" };
		const devices = [admittedDevice(entry)];
		const sig = await crypto.sign(canonicalAdmit(devices));
		return { record: { kind: "admit", key: ctx.ownKey, devices, sig } };
	};
}

/** The judge an inviting host runs, over its own verify and the admission sign its crypto host
 * exposes, against the roster it is sharing. */
export function inviterJudge(
	admission: InviteAdmission,
	roster: RosterPayload,
	verify: (key: string, message: string, sig: string) => Promise<boolean>,
	admissionSign: (password: string, saltB64: string, message: string) => Promise<string>,
	required: boolean = flags.rosterRequireAdmission,
): (entry: RosterEntry, record: AdmissionRecord | undefined) => Promise<JoinerVerdict> {
	return joinerJudge(
		{
			verify,
			sign: (message) => admissionSign(admission.password, admission.saltB64, message),
		},
		{ ownKey: admission.ownKey, records: roster.records ?? [], required },
	);
}

/** What an enrolled joiner adds to the inviter's roster: its entry, and the record it was let in on
 * when that is an admit naming it. Null when `json` isn't an introduction. */
export function joinerRoster(json: string): RosterPayload | null {
	const hello = parseIntroduction(json);
	if (!hello) return null;
	const { entry, record } = hello;
	const keep = record?.kind === "admit" && named(entry, [record]);
	return { devices: [entry], revoked: [], ...(keep ? { records: [record] } : {}) };
}
