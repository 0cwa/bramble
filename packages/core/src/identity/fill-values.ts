// An identity's values for one form section, computed in the background: only the families the
// section asks for, each in the forms a field might take. The content script picks the form that
// fits each field. See docs/identities.md, "Values".

import type { IdentityIndexEntry } from "../adapters/autofill";
import { birthdayParts } from "./birthday";
import { countryByCode, countryCandidates, resolveCountry } from "./countries";
import { fullName, splitSurnames } from "./names";
import { type PhoneForms, phoneForms } from "./phone";
import { regionCandidates } from "./regions";
import { type IdentitySlot, slotFamily } from "./slots";
import { splitHouseNumber, streetLines } from "./street";

export interface IdentityFillValues {
	name?: {
		full?: string;
		title?: string[];
		first?: string;
		middle?: string;
		last?: string;
		last1?: string;
		last2?: string;
	};
	email?: string;
	/** The phone's forms, and the number as the person stored it (its extension aside). */
	phone?: PhoneForms & { typed: string };
	company?: string;
	street?: { lines: string[]; name?: string; number?: string };
	city?: string;
	region?: string[];
	postal?: string[];
	country?: { code: string; candidates: string[] };
	birthday?: { iso: string; monthNames: string[] };
}

/** An extension typed after the number: "ext 22", "x22", "#22". */
const EXTENSION_RE = /\s*(?:ext\.?|extension|x|#)\s*\d+\s*$/i;

const dedupe = (values: (string | undefined)[]) => [
	...new Set(values.filter((v): v is string => !!v)),
];

/** Honorifics by meaning, then by language. */
// Mrs, Ms and Miss stay apart: a list offering all three must get the one the person chose.
const HONORIFICS: Record<string, Record<string, string[]>> = {
	mr: { en: ["Mr", "Mister"], de: ["Herr"], fr: ["M."], es: ["Sr."], it: ["Sig."], pt: ["Sr."] },
	mrs: { en: ["Mrs"], de: ["Frau"], fr: ["Mme"], es: ["Sra."], it: ["Sig.ra"], pt: ["Sra."] },
	ms: { en: ["Ms"], de: ["Frau"], fr: ["Mme"], es: ["Sra."], it: ["Sig.ra"], pt: ["Sra."] },
	miss: { en: ["Miss"], de: ["Frau"], fr: ["Mlle"], es: ["Srta."], it: ["Sig.na"], pt: ["Srta."] },
	dr: { en: ["Dr", "Dr."], de: ["Dr."], fr: ["Dr"], es: ["Dr."], it: ["Dr."], pt: ["Dr."] },
};

const MEANING: Record<string, string> = {
	mr: "mr",
	mister: "mr",
	herr: "mr",
	m: "mr",
	sr: "mr",
	sig: "mr",
	ms: "ms",
	frau: "ms",
	mrs: "mrs",
	mme: "mrs",
	madame: "mrs",
	sra: "mrs",
	sigra: "mrs",
	miss: "miss",
	mlle: "miss",
	srta: "miss",
	signa: "miss",
	dr: "dr",
};

const baseLanguages = (langs: readonly string[]) =>
	dedupe([...langs.map((l) => l.toLowerCase().split("-")[0]), "en"]);

/** The title as stored, with and without its dot, then what it is called in `langs` and English. */
function titleCandidates(title: string, langs: readonly string[]): string[] {
	const bare = title.replace(/\.$/, "");
	const meaning = MEANING[bare.toLowerCase().replace(/[.\s]/g, "")];
	const table = meaning ? HONORIFICS[meaning] : undefined;
	const equivalents = baseLanguages(langs).flatMap((lang) => table?.[lang ?? ""] ?? []);
	return dedupe([title, bare, `${bare}.`, ...equivalents]);
}

/** As stored, without spaces, and a ZIP+4's first five digits. */
function postalCandidates(code: string): string[] {
	return dedupe([code, code.replace(/\s+/g, ""), /^(\d{5})-\d{4}$/.exec(code.trim())?.[1]]);
}

/** The birthday's month, long and short, in `langs` and English. */
function monthNames(iso: string, langs: readonly string[]): string[] {
	const month = Number(birthdayParts(iso)?.m);
	const date = new Date(Date.UTC(2020, month - 1, 1));
	return dedupe(
		[...langs, "en"].flatMap((locale) =>
			(["long", "short"] as const).map((style) => {
				try {
					return new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" }).format(date);
				} catch {
					return undefined;
				}
			}),
		),
	);
}

export function identityFillValues(
	entry: IdentityIndexEntry,
	slots: readonly IdentitySlot[],
	langs: readonly string[],
): IdentityFillValues {
	const families = new Set(slots.map(slotFamily));
	const address = entry.address ?? {};
	const storedCountry = address.country?.trim();
	const alpha2 = storedCountry
		? (countryByCode(storedCountry)?.alpha2 ?? resolveCountry(storedCountry, langs) ?? undefined)
		: undefined;
	const out: IdentityFillValues = {};

	if (families.has("name")) {
		const p = entry.person ?? {};
		const name: NonNullable<IdentityFillValues["name"]> = {};
		const full = fullName(p);
		if (full) name.full = full;
		if (p.title) name.title = titleCandidates(p.title, langs);
		if (p.first) name.first = p.first;
		if (p.middle) name.middle = p.middle;
		if (p.last) {
			name.last = p.last;
			const [last1, last2] = splitSurnames(p.last);
			if (last1) name.last1 = last1;
			if (last2) name.last2 = last2;
		}
		if (Object.keys(name).length > 0) out.name = name;
	}
	if (families.has("email") && entry.email) out.email = entry.email;
	if (families.has("phone") && entry.phone) {
		const forms = phoneForms(entry.phone, alpha2);
		if (forms) out.phone = { ...forms, typed: entry.phone.replace(EXTENSION_RE, "").trim() };
	}
	if (families.has("company") && entry.company) out.company = entry.company;
	if (families.has("street")) {
		const lines = streetLines(address.street);
		if (lines.length > 0) {
			const street: NonNullable<IdentityFillValues["street"]> = { lines };
			if (slots.includes("street.name") || slots.includes("street.number")) {
				const split = splitHouseNumber(lines[0]!, alpha2);
				street.name = split?.name ?? lines[0]!;
				if (split) street.number = split.number;
			}
			out.street = street;
		}
	}
	if (families.has("city") && address.city) out.city = address.city;
	if (families.has("region") && address.region)
		out.region = regionCandidates(address.region, alpha2);
	if (families.has("postal") && address.postalCode)
		out.postal = postalCandidates(address.postalCode);
	if (families.has("country") && storedCountry) {
		out.country = {
			code: alpha2 ?? storedCountry,
			candidates: countryCandidates(alpha2 ?? storedCountry, langs),
		};
	}
	if (families.has("birthday") && entry.birthday && birthdayParts(entry.birthday)) {
		out.birthday = { iso: entry.birthday, monthNames: monthNames(entry.birthday, langs) };
	}
	return out;
}
