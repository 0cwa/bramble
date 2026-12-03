import type { IdentityEntryData } from "../hooks/useVault";

const PERSON = new Set(["title", "first", "middle", "last"]);
const ADDRESS = new Set(["street", "city", "region", "postalCode", "country"]);

/** Subfields a newer build added to the name or the address, so an export still carries them. */
export function newerSubfields(e: IdentityEntryData): { key: string; value: string }[] {
	const pick = (prefix: string, o: object | undefined, known: Set<string>) =>
		Object.entries(o ?? {})
			.filter(([k, v]) => !known.has(k) && typeof v === "string" && v !== "")
			.map(([k, v]) => ({ key: `${prefix}.${k}`, value: v as string }));
	return [...pick("person", e.person, PERSON), ...pick("address", e.address, ADDRESS)];
}
