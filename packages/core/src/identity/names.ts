// A person's name as forms ask for it. The full name is composed here, never stored. See
// docs/identities.md, "What an identity holds".

import type { IdentityPerson } from "../hooks/useVault";

/** Scripts whose names are written family first with no space between the parts. */
const FAMILY_FIRST_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Words that belong to the surname after them: "de la Cruz", "van Beethoven". */
const PARTICLES = new Set([
	"al",
	"bin",
	"da",
	"das",
	"de",
	"del",
	"della",
	"den",
	"der",
	"di",
	"dos",
	"du",
	"el",
	"ibn",
	"la",
	"le",
	"ten",
	"ter",
	"van",
	"von",
]);

const clean = (s?: string) => s?.trim() ?? "";

/** First, middle and last as one name; family first, unspaced, for Han, kana and Hangul. */
export function fullName(p: IdentityPerson | undefined): string {
	const first = clean(p?.first);
	const middle = clean(p?.middle);
	const last = clean(p?.last);
	if (FAMILY_FIRST_RE.test(`${first}${last}`)) return `${last}${middle}${first}`;
	return [first, middle, last].filter(Boolean).join(" ");
}

/** A full name split into first and last, for an import that only has the whole. */
export function splitFullName(full: string): IdentityPerson {
	const words = full.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return {};
	if (words.length === 1) return { first: words[0] };
	let start = words.length - 1;
	while (start > 1 && PARTICLES.has(words[start - 1]!.toLowerCase())) start--;
	return { first: words.slice(0, start).join(" "), last: words.slice(start).join(" ") };
}

/** A last name split into first and second surname, for forms that ask for two. */
export function splitSurnames(last: string): [string, string] {
	const trimmed = last.trim();
	const space = trimmed.search(/\s/);
	if (space < 0) return [trimmed, ""];
	return [trimmed.slice(0, space), trimmed.slice(space).trim()];
}
