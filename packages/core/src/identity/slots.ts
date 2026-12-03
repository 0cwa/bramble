// The details a form field can ask for, and how they group. Shared by the extension's detection
// (as types), the background's fill values and the pick token. See docs/identities.md, "Slots".

export const IDENTITY_SLOTS = [
	"name.full",
	"name.title",
	"name.first",
	"name.middle",
	"name.middleInitial",
	"name.last",
	"name.last1",
	"name.last2",
	"email",
	"email.confirm",
	"phone",
	"phone.countryCode",
	"phone.national",
	"phone.areaCode",
	"phone.local",
	"phone.localPrefix",
	"phone.localSuffix",
	"phone.extension",
	"company",
	"street",
	"street.line1",
	"street.line2",
	"street.line3",
	"street.name",
	"street.number",
	"city",
	"region",
	"postal",
	"postal.part1",
	"postal.part2",
	"country",
	"birthday",
	"birthday.day",
	"birthday.month",
	"birthday.year",
] as const;

export type IdentitySlot = (typeof IDENTITY_SLOTS)[number];

/** The kinds of detail the menu's "Fills" line names, and a pick token allows. */
export type DetailKind = "name" | "email" | "phone" | "company" | "address" | "birthday";

const SLOT_SET: ReadonlySet<string> = new Set(IDENTITY_SLOTS);

export function isIdentitySlot(value: unknown): value is IdentitySlot {
	return typeof value === "string" && SLOT_SET.has(value);
}

/** The part before the dot: "street.line2" is a "street". */
export function slotFamily(slot: IdentitySlot): string {
	return slot.split(".")[0] ?? slot;
}

/** The kind of detail a slot holds; street, city, region, postal code and country are address. */
export function detailKind(slot: IdentitySlot): DetailKind {
	const family = slotFamily(slot);
	if (family === "name" || family === "email" || family === "phone" || family === "company") {
		return family;
	}
	return family === "birthday" ? "birthday" : "address";
}
