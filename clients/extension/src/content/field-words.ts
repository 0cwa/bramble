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
		.replace(/[_\-.$[\]]+/g, " ");
}

const PREFIX_WORDS = new Set(PREFIXES);

function splitPrefix(word: string): string {
	if (PREFIX_WORDS.has(word)) return word;
	for (const prefix of PREFIXES) {
		if (word.startsWith(prefix) && word.length - prefix.length >= 3) {
			return `${prefix} ${word.slice(prefix.length)}`;
		}
	}
	return word;
}

/** The folded words of `el`'s `name` then `id`. */
export function fieldWords(el: Element): string {
	const raw = [el.getAttribute("name") ?? "", el.getAttribute("id") ?? ""].map(words).join(" ");
	return foldText(raw).split(" ").filter(Boolean).map(splitPrefix).join(" ");
}
