// Custom field types: recovery codes, links and the Login ID. See docs/custom-fields.md.

import type { CustomField } from "../hooks/useVault";

/** What a custom field is, as the editor's Type menu names it. */
export type CustomFieldKind = "text" | "password" | "link" | "codes" | "login-id";

/** A field's kind. A `type` this build doesn't know reads as text or password, as before types. */
export function fieldKind(field: CustomField): CustomFieldKind {
	if (field.type === "link" || field.type === "codes" || field.type === "login-id") {
		return field.type;
	}
	return field.hidden ? "password" : "text";
}

const BULLET = /^[-*•·‣◦]\s+/;
const NUMBERING = /^(?:#\d{1,3}\s+|\d{1,3}[.):]\s+)/;
const PIECES = /\s*[,;]\s*|\t+|\s{2,}/;

/** A code's look: letters and digits as `x`, everything else as it is. */
const shapeOf = (piece: string) => piece.replace(/[\p{L}\p{N}]/gu, "x");

/**
 * The codes in pasted text, and the lines left out as not codes. One code per line; a line splits
 * further only at commas, semicolons, tabs or wide gaps. A list's codes share one look, so a piece
 * whose look no other piece has (a heading, "Keep these safe") is left out; with no repeated look at
 * all, a piece is a code when it has a digit or no space.
 */
export function parseRecoveryCodes(text: string): { codes: string[]; skipped: string[] } {
	const pieces: string[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim().replace(BULLET, "").replace(NUMBERING, "");
		for (const piece of line.split(PIECES)) {
			const p = piece.trim();
			if (p) pieces.push(p);
		}
	}
	const counts = new Map<string, number>();
	for (const p of pieces) counts.set(shapeOf(p), (counts.get(shapeOf(p)) ?? 0) + 1);
	const repeats = [...counts.values()].some((n) => n > 1);
	const isCode = (p: string) =>
		repeats ? (counts.get(shapeOf(p)) ?? 0) > 1 : /\p{N}/u.test(p) || !/\s/.test(p);
	const codes: string[] = [];
	const skipped: string[] = [];
	for (const p of pieces) {
		if (!isCode(p)) skipped.push(p);
		else if (!codes.includes(p)) codes.push(p);
	}
	return { codes, skipped };
}

/** A recovery codes field's codes, in order. */
export function codesOf(field: CustomField): string[] {
	return field.value
		.split(/\r?\n/)
		.map((c) => c.trim())
		.filter(Boolean);
}

/** The first code not marked used. */
export function nextUnusedCode(field: CustomField): string | undefined {
	const used = new Set(field.used);
	return codesOf(field).find((c) => !used.has(c));
}

/** `field` with exactly `used` marked, in the codes' order; no `used` when none are. */
function withUsed(field: CustomField, used: ReadonlySet<string>): CustomField {
	const { used: _old, ...rest } = field;
	const marks = codesOf(field).filter((c) => used.has(c));
	return marks.length > 0 ? { ...rest, used: marks } : rest;
}

/** The fields with one code of the field at `index` marked used or not. */
export function setCodeUsed(
	fields: readonly CustomField[],
	index: number,
	code: string,
	used: boolean,
): CustomField[] {
	return fields.map((field, i) => {
		if (i !== index) return field;
		const marks = new Set(field.used);
		if (used) marks.add(code);
		else marks.delete(code);
		return withUsed(field, marks);
	});
}

/** The Login ID's value, when a login has one with a value. */
export function loginIdOf(fields: readonly CustomField[] | undefined): string | undefined {
	return fields?.find((f) => f.type === "login-id" && f.value)?.value;
}

/** What autofill puts in a login's username box: its Login ID, else its Username. */
export function fillUsername(login: {
	username: string;
	customFields?: readonly CustomField[];
}): string {
	return loginIdOf(login.customFields) ?? login.username;
}

const withoutUsed = ({ used: _used, ...rest }: CustomField) => JSON.stringify(rest);

/**
 * Two versions' custom fields that differ only in which recovery codes are marked used, with every
 * code either marked; null for any other difference. Sync combines these instead of conflicting.
 */
export function combineUsedMarks(
	a: readonly CustomField[] | undefined,
	b: readonly CustomField[] | undefined,
): CustomField[] | null {
	if (!a || !b || a.length !== b.length) return null;
	const out: CustomField[] = [];
	for (const [i, field] of a.entries()) {
		const other = b[i];
		if (!other || withoutUsed(field) !== withoutUsed(other)) return null;
		out.push(withUsed(field, new Set([...(field.used ?? []), ...(other.used ?? [])])));
	}
	return out;
}
