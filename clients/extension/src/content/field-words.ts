// A field's `name` and `id` as words, so `billing[address][postcode]`, `ctl00$Main$txtZipCode` and
// `shippingAddress.firstName` can be read against the lexicon. See docs/identities.md.

import { foldText } from "./identity-terms";

/** Prefixes forms glue to a word with no separator: `billingcity`, `shipzip`, `username`. */
const PREFIXES = [
	"shipping",
	"delivery",
	"customer",
	"billing",
	"invoice",
	"contact",
	"mailing",
	"primary",
	"personal",
	"bill",
	"ship",
	"home",
	"work",
	"user",
];

function words(raw: string): string {
	return raw
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.replace(/([A-Za-z])(\d)/g, "$1 $2")
		.replace(/(\d)([A-Za-z])/g, "$1 $2")
		.replace(/[_\-.$[\]]+/g, " ");
}

const PREFIX_WORDS = new Set(PREFIXES);

/** A word that says whose field it is (billing, shipping) rather than what it is. */
export const isPrefixWord = (word: string): boolean => PREFIX_WORDS.has(word);

function splitPrefix(word: string): string {
	if (PREFIX_WORDS.has(word)) return word;
	for (const prefix of PREFIXES) {
		if (word.startsWith(prefix) && word.length - prefix.length >= 3) {
			return `${prefix} ${word.slice(prefix.length)}`;
		}
	}
	return word;
}

/** The last segment of a name or id: `textCity` in `ctl00$Main$AddressDetails$textCity`, the field
 *  itself rather than its container. Underscores separate segments only in a long path
 *  (`ctl00_Content_Name_txtFirst`), so `billing_first_name` stays whole. */
function lastSegment(raw: string): string {
	const segments = raw.split(/[^A-Za-z0-9_-]+/).filter(Boolean);
	const last = segments.at(-1) ?? "";
	const parts = last.split("_").filter(Boolean);
	return parts.length >= 4 ? (parts.at(-1) ?? last) : last;
}

const fold = (raw: string) =>
	foldText(words(raw)).split(" ").filter(Boolean).map(splitPrefix).join(" ");

/** The folded words of the last segment of `el`'s `name`, then of its `id`, read apart. */
export function ownWords(el: Element): [string, string] {
	return [
		fold(lastSegment(el.getAttribute("name") ?? "")),
		fold(lastSegment(el.getAttribute("id") ?? "")),
	];
}

/** The folded words of `el`'s `name` then `id`. */
export function fieldWords(el: Element): string {
	const raw = [el.getAttribute("name") ?? "", el.getAttribute("id") ?? ""].map(words).join(" ");
	return foldText(raw).split(" ").filter(Boolean).map(splitPrefix).join(" ");
}
