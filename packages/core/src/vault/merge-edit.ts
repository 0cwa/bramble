// What an edit saves: the opened version with the form's fields laid over it, objects one level
// down, so a subfield a newer build added to an address or a name survives an older form. See
// docs/identities.md, "Why person and address are nested".

import type { EntryData } from "../hooks/useVault";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);

/** `data` without the object fields that hold nothing defined. */
export function withoutEmptyObjects<T extends EntryData>(data: T): T {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(data)) {
		if (!isPlainObject(value)) {
			out[key] = value;
			continue;
		}
		const defined = Object.entries(value).filter(([, v]) => v !== undefined);
		if (defined.length > 0) out[key] = Object.fromEntries(defined);
	}
	return out as T;
}

/** `edited` laid over `kept`; where both hold an object, `edited`'s keys over `kept`'s. */
export function mergeEdit(kept: Omit<EntryData, "id">, edited: EntryData): EntryData {
	const before = kept as Record<string, unknown>;
	const merged: Record<string, unknown> = { ...before, ...edited };
	for (const [key, value] of Object.entries(edited)) {
		if (isPlainObject(value) && isPlainObject(before[key])) {
			merged[key] = { ...before[key], ...value };
		}
	}
	return withoutEmptyObjects(merged as unknown as EntryData);
}
