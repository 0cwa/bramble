// Every form a stored phone number can take, for the boxes forms split it into. The number is kept
// as typed; these are derived when a form needs one. See docs/identities.md, "Values".

import { COUNTRIES, type Country, countryByCode } from "./countries";

export interface PhoneForms {
	/** "+1 (416) 555-0100" (as typed after the calling code), then digits only. */
	international: string[];
	/** "(416) 555-0100" with the trunk prefix where the country has one, then digits only. */
	national: string[];
	/** "+1", then "1". Empty when no calling code is known. */
	countryCode: string[];
	/** North American numbers only. */
	areaCode?: string;
	local?: string;
	localPrefix?: string;
	localSuffix?: string;
	extension?: string;
}

const EXTENSION_RE = /\s*(?:ext\.?|extension|x|#)\s*(\d+)\s*$/i;

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** `text` without its first `n` digits and the separators after them. */
function dropDigits(text: string, n: number): string {
	let seen = 0;
	let i = 0;
	while (i < text.length && seen < n) {
		if (/\d/.test(text[i]!)) seen++;
		i++;
	}
	return text.slice(i).replace(/^[\s.\-/]+/, "");
}

/** The country a "+"-number's leading digits call, preferring `hint` where it shares the code. */
function callingCountry(digits: string, hint: Country | undefined): Country | undefined {
	for (const length of [3, 2, 1]) {
		const prefix = digits.slice(0, length);
		if (hint?.calling === prefix) return hint;
		const match = COUNTRIES.find((c) => c.calling === prefix);
		if (match) return match;
	}
	return undefined;
}

/** The forms of `raw` for `country` (an alpha-2 code); null when it holds no digits. */
export function phoneForms(raw: string, country: string | undefined): PhoneForms | null {
	const ext = EXTENSION_RE.exec(raw);
	const main = (ext ? raw.slice(0, ext.index) : raw).trim();
	if (!digitsOf(main)) return null;
	const hint = country ? countryByCode(country) : undefined;

	let where: Country | undefined;
	let nsnText: string;
	if (main.startsWith("+")) {
		where = callingCountry(digitsOf(main), hint);
		const callingDigits = where?.calling.length ?? 0;
		// "+44 (0)20 ..." writes the trunk prefix in brackets; it isn't part of the number.
		nsnText = dropDigits(main, callingDigits).replace(/^\(0\)\s*/, "");
	} else {
		where = hint;
		nsnText = main;
		const digits = digitsOf(main);
		if (where?.calling === "1" && digits.length === 11 && digits.startsWith("1")) {
			nsnText = dropDigits(main, 1);
		} else if (where?.trunk && !where.trunkKept && digits.startsWith(where.trunk)) {
			nsnText = dropDigits(main, where.trunk.length);
		}
	}

	const calling = where?.calling ?? "";
	const nsn = digitsOf(nsnText);
	const trunk = where?.trunk && !where.trunkKept ? where.trunk : "";
	const forms: PhoneForms = {
		international: calling
			? [main.startsWith("+") ? main : `+${calling} ${nsnText}`, `+${calling}${nsn}`]
			: [],
		national: [`${trunk}${nsnText}`, `${trunk}${nsn}`],
		countryCode: calling ? [`+${calling}`, calling] : [],
	};
	if (calling === "1" && nsn.length === 10) {
		forms.areaCode = nsn.slice(0, 3);
		forms.local = nsn.slice(3);
		forms.localPrefix = nsn.slice(3, 6);
		forms.localSuffix = nsn.slice(6);
	}
	if (ext?.[1]) forms.extension = ext[1];
	return forms;
}
