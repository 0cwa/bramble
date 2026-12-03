// The street as forms ask for it: whole, by numbered line, or as a name and a house number. It is
// stored as one multi-line value. See docs/identities.md, "Values".

/** Countries that write the house number before the street name. */
const NUMBER_FIRST = new Set(["US", "CA", "GB", "IE", "FR", "AU", "NZ"]);
/** Countries that write it after. */
const NUMBER_LAST = new Set([
	"DE",
	"AT",
	"CH",
	"NL",
	"BE",
	"DK",
	"SE",
	"NO",
	"FI",
	"IT",
	"ES",
	"PT",
	"BR",
	"PL",
	"CZ",
]);

const HOUSE_NUMBER_RE = /^\d+[a-zA-Z]?([-/]\d+[a-zA-Z]?)?$/;

/** The street's lines, trimmed, with empty ones dropped. */
export function streetLines(street: string | undefined): string[] {
	return (street ?? "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
}

/** `lines` spread over `boxes` boxes: one each, the last box taking the rest joined with ", ". */
export function fitLines(lines: readonly string[], boxes: number): string[] {
	const out = Array.from({ length: boxes }, (_, i) => lines[i] ?? "");
	if (boxes > 0 && lines.length > boxes) out[boxes - 1] = lines.slice(boxes - 1).join(", ");
	return out;
}

const stripComma = (s: string) => s.replace(/,$/, "").trim();

function numberAtStart(words: string[]) {
	const number = stripComma(words[0] ?? "");
	if (words.length < 2 || !HOUSE_NUMBER_RE.test(number)) return null;
	return { name: stripComma(words.slice(1).join(" ")), number };
}

function numberAtEnd(words: string[]) {
	const number = words.at(-1) ?? "";
	if (words.length < 2 || !HOUSE_NUMBER_RE.test(number)) return null;
	return { name: stripComma(words.slice(0, -1).join(" ")), number };
}

/** Line 1 as a street name and a house number, where the identity's country puts the number;
 *  null when it doesn't split cleanly. */
export function splitHouseNumber(
	line1: string,
	country?: string,
): { name: string; number: string } | null {
	const words = line1.trim().split(/\s+/).filter(Boolean);
	const code = country?.toUpperCase() ?? "";
	if (NUMBER_FIRST.has(code)) return numberAtStart(words);
	if (NUMBER_LAST.has(code)) return numberAtEnd(words);
	const start = numberAtStart(words);
	const end = numberAtEnd(words);
	return start && end ? null : (start ?? end);
}
