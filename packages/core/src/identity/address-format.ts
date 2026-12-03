// An address laid out the way its country writes one, for the detail view and for copying it
// whole. See docs/identities.md, "Values".

import type { IdentityAddress } from "../hooks/useVault";
import { countryByCode } from "./countries";
import { streetLines } from "./street";

/** Countries that write the postal code before the city. */
const POSTAL_FIRST = new Set([
	"AT",
	"BE",
	"BR",
	"CH",
	"DE",
	"DK",
	"ES",
	"FI",
	"FR",
	"IT",
	"NL",
	"NO",
	"PL",
	"PT",
	"SE",
]);

const join = (parts: (string | undefined)[], sep = " ") =>
	parts
		.map((p) => p?.trim())
		.filter(Boolean)
		.join(sep);

function countryName(country: string | undefined, locale: string): string {
	if (!country) return "";
	if (country.length !== 2 || !countryByCode(country)) return country;
	try {
		return new Intl.DisplayNames([locale], { type: "region" }).of(country.toUpperCase()) ?? country;
	} catch {
		return country;
	}
}

/** The address's lines for `locale`, missing parts left out. */
export function formatAddress(a: IdentityAddress | undefined, locale: string): string[] {
	if (!a) return [];
	const code = a.country?.toUpperCase() ?? "";
	const lines = streetLines(a.street);
	const { city, region, postalCode } = a;
	if (code === "GB" || code === "IE") {
		lines.push(join([city]), join([region]), join([postalCode]));
	} else if (POSTAL_FIRST.has(code)) {
		lines.push(join([postalCode, city]), join([region]));
	} else if (code === "JP") {
		lines.unshift(postalCode ? `〒${postalCode.trim()}` : "", join([region, city]));
	} else if (code === "AU") {
		lines.push(join([city, region, postalCode]));
	} else {
		lines.push(join([join([city, region], ", "), postalCode]));
	}
	lines.push(countryName(a.country, locale));
	return lines.filter(Boolean);
}
