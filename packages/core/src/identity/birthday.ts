// A birthday is stored as YYYY-MM-DD. Imports bring it in their own shapes; anything that can't be
// read for sure stays with the import as text. See docs/identities.md, "Importing and exporting".

const MONTHS = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
];

const pad = (n: number) => String(n).padStart(2, "0");

function iso(y: number, m: number, d: number): string | null {
	const date = new Date(Date.UTC(y, m - 1, d));
	const real =
		date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
	return real && y > 0 ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** An English month's number from its name or a short form of it ("Aug", "Sept"); 0 if none. */
function monthNumber(name: string): number {
	const word = name.toLowerCase();
	return MONTHS.findIndex((m) => m === word || (word.length >= 3 && m.startsWith(word))) + 1;
}

/** A date of numbers in an order only one reading allows: the year first, or the year last with
 *  a day over 12 first or second. "08/09/1990" could be either, so it isn't read. */
function numericDate(text: string): string | null | undefined {
	const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(text);
	if (!m) return undefined;
	const [, first = "", second = "", third = ""] = m;
	const [a, b, c] = [Number(first), Number(second), Number(third)];
	if (first.length === 4) return iso(a, b, c);
	if (third.length !== 4) return null;
	if (a > 12 && b <= 12) return iso(c, b, a);
	if (b > 12 && a <= 12) return iso(c, a, b);
	return null;
}

/**
 * YYYY-MM-DD from an ISO date, unix seconds, a numeric date only one order can read, or an
 * English month written out ("August,23,1990", "23 August 1990", "Aug 23, 1990"); null otherwise.
 */
export function parseBirthday(raw: string | number): string | null {
	if (typeof raw === "number" || /^\d{5,}$/.test(raw.trim())) {
		const date = new Date(Number(raw) * 1000);
		if (Number.isNaN(date.getTime())) return null;
		return iso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
	}
	const text = raw.trim();
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (isoMatch) return iso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
	const numeric = numericDate(text);
	if (numeric !== undefined) return numeric;
	const monthFirst =
		/^([A-Za-z]+)\.?,\s*(\d{1,2}),\s*(\d{4})$/.exec(text) ??
		/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
	if (monthFirst) {
		const month = monthNumber(monthFirst[1]!);
		return month ? iso(Number(monthFirst[3]), month, Number(monthFirst[2])) : null;
	}
	const dayFirst = /^(\d{1,2})\.?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(text);
	if (dayFirst) {
		const month = monthNumber(dayFirst[2]!);
		return month ? iso(Number(dayFirst[3]), month, Number(dayFirst[1])) : null;
	}
	return null;
}

/** A stored birthday's year, month and day, or null when it isn't one. */
export function birthdayParts(value: string): { y: string; m: string; d: string } | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	return match ? { y: match[1]!, m: match[2]!, d: match[3]! } : null;
}
