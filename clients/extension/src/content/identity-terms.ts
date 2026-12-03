// The identity lexicon, compiled once per page. The terms live in a data file core shares with the
// Android app; this module only turns them into regular expressions. See docs/identities.md,
// "The lexicon".

import lexicon from "@core/identity/lexicon.json";

/** Text as labels and terms compare: lower case, Latin diacritics and "ß" folded, "&" read as
 *  "and", punctuation as spaces. Kept in step with core's identity/fold.ts by a test; the content
 *  script can't import core at run time. */
export function foldText(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.normalize("NFC")
		.replace(/ß/g, "ss")
		.replace(/&/g, " and ")
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
		.trim();
}

export interface SlotTerms {
	/** Names the slot alone. */
	strong: RegExp | null;
	/** Counts only with other identity fields beside it. */
	weak: RegExp | null;
	/** Vetoes the slot. */
	negative: RegExp | null;
	/** Must be a whole label. */
	exact: ReadonlySet<string>;
}

type TermsByLanguage = Record<string, readonly string[]>;
type SlotJson = Partial<Record<"strong" | "weak" | "negative" | "exact", TermsByLanguage>>;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One term as a pattern: a space matches zero or one whitespace, ASCII terms are word-bounded. */
function pattern(term: string): string {
	const body = term.split(" ").map(escapeRegExp).join("\\s?");
	return /^[a-z0-9 ]+$/.test(term) ? `\\b${body}\\b` : body;
}

/** Every language's terms as one global expression, longest first, so each place it matches
 *  takes the longest term there. */
function compile(byLanguage: TermsByLanguage | undefined): RegExp | null {
	const terms = [...new Set(Object.values(byLanguage ?? {}).flat())].filter(Boolean);
	if (terms.length === 0) return null;
	terms.sort((a, b) => b.length - a.length);
	return new RegExp(terms.map(pattern).join("|"), "u");
}

export function compileLexicon(json: unknown): Record<string, SlotTerms> {
	const slots = (json as { slots?: Record<string, SlotJson> }).slots ?? {};
	const out: Record<string, SlotTerms> = {};
	for (const [slot, terms] of Object.entries(slots)) {
		out[slot] = {
			strong: compile(terms.strong),
			weak: compile(terms.weak),
			negative: compile(terms.negative),
			exact: new Set(Object.values(terms.exact ?? {}).flat()),
		};
	}
	return out;
}

// A global copy per expression for matchAll; the shared ones stay stateless for test().
const globals = new WeakMap<RegExp, RegExp>();

/** The length of the longest term `re` finds anywhere in `text`, 0 for none. */
export function longestMatch(re: RegExp | null, text: string): number {
	if (!re || !text) return 0;
	let global = globals.get(re);
	if (!global) {
		global = new RegExp(re.source, `${re.flags}g`);
		globals.set(re, global);
	}
	let longest = 0;
	for (const match of text.matchAll(global)) longest = Math.max(longest, match[0].length);
	return longest;
}

export const IDENTITY_TERMS: Record<string, SlotTerms> = compileLexicon(lexicon);
