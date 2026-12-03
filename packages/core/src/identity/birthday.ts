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

/** YYYY-MM-DD from an ISO date, an English "Month,D,YYYY" or unix seconds; null otherwise. */
export function parseBirthday(raw: string | number): string | null {
	if (typeof raw === "number" || /^\d{5,}$/.test(raw.trim())) {
		const date = new Date(Number(raw) * 1000);
		if (Number.isNaN(date.getTime())) return null;
		return iso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
	}
	const text = raw.trim();
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (isoMatch) return iso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
	const named = /^([A-Za-z]+)\.?,\s*(\d{1,2}),\s*(\d{4})$/.exec(text);
	if (named) {
		const word = named[1]!.toLowerCase();
		const month = MONTHS.findIndex((m) => m === word || (word.length >= 3 && m.startsWith(word)));
		if (month >= 0) return iso(Number(named[3]), month + 1, Number(named[2]));
	}
	return null;
}

/** A stored birthday's year, month and day, or null when it isn't one. */
export function birthdayParts(value: string): { y: string; m: string; d: string } | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	return match ? { y: match[1]!, m: match[2]!, d: match[3]! } : null;
}
