// Provinces, states and territories for the countries whose forms list them, so a stored "ON"
// can choose "Ontario" in a dropdown and the other way round. Other countries' regions fill as
// typed. See docs/identities.md, "Values".

import { fold } from "./fold";

export interface Region {
	code: string;
	name: string;
}

// code, name, then other names a person or an old form writes.
const LISTS: Record<string, readonly (readonly string[])[]> = {
	CA: [
		["AB", "Alberta", "Alta."],
		["BC", "British Columbia"],
		["MB", "Manitoba", "Man."],
		["NB", "New Brunswick"],
		["NL", "Newfoundland and Labrador", "Newfoundland", "Nfld."],
		["NS", "Nova Scotia"],
		["NT", "Northwest Territories", "N.W.T."],
		["NU", "Nunavut", "Nvt."],
		["ON", "Ontario", "Ont."],
		["PE", "Prince Edward Island", "P.E.I."],
		["QC", "Quebec", "Québec", "Que.", "Qué.", "PQ"],
		["SK", "Saskatchewan", "Sask."],
		["YT", "Yukon", "Yukon Territory", "Y.T."],
	],
	US: [
		["AL", "Alabama"],
		["AK", "Alaska"],
		["AZ", "Arizona"],
		["AR", "Arkansas"],
		["CA", "California"],
		["CO", "Colorado"],
		["CT", "Connecticut"],
		["DE", "Delaware"],
		["DC", "District of Columbia", "Washington DC"],
		["FL", "Florida"],
		["GA", "Georgia"],
		["HI", "Hawaii"],
		["ID", "Idaho"],
		["IL", "Illinois"],
		["IN", "Indiana"],
		["IA", "Iowa"],
		["KS", "Kansas"],
		["KY", "Kentucky"],
		["LA", "Louisiana"],
		["ME", "Maine"],
		["MD", "Maryland"],
		["MA", "Massachusetts"],
		["MI", "Michigan"],
		["MN", "Minnesota"],
		["MS", "Mississippi"],
		["MO", "Missouri"],
		["MT", "Montana"],
		["NE", "Nebraska"],
		["NV", "Nevada"],
		["NH", "New Hampshire"],
		["NJ", "New Jersey"],
		["NM", "New Mexico"],
		["NY", "New York"],
		["NC", "North Carolina"],
		["ND", "North Dakota"],
		["OH", "Ohio"],
		["OK", "Oklahoma"],
		["OR", "Oregon"],
		["PA", "Pennsylvania"],
		["RI", "Rhode Island"],
		["SC", "South Carolina"],
		["SD", "South Dakota"],
		["TN", "Tennessee"],
		["TX", "Texas"],
		["UT", "Utah"],
		["VT", "Vermont"],
		["VA", "Virginia"],
		["WA", "Washington"],
		["WV", "West Virginia"],
		["WI", "Wisconsin"],
		["WY", "Wyoming"],
		["AS", "American Samoa"],
		["GU", "Guam"],
		["MP", "Northern Mariana Islands"],
		["PR", "Puerto Rico"],
		["VI", "U.S. Virgin Islands", "Virgin Islands"],
		["AA", "Armed Forces Americas"],
		["AE", "Armed Forces Europe"],
		["AP", "Armed Forces Pacific"],
	],
	AU: [
		["ACT", "Australian Capital Territory"],
		["NSW", "New South Wales"],
		["NT", "Northern Territory"],
		["QLD", "Queensland"],
		["SA", "South Australia"],
		["TAS", "Tasmania"],
		["VIC", "Victoria"],
		["WA", "Western Australia"],
	],
};

/** Spaces dropped too, so "B.C." reads as "BC". */
const key = (s: string) => fold(s).replace(/ /g, "");

/** The country's list, for the editor's dropdown; undefined where forms take free text. */
export function regionList(country: string | undefined): Region[] | undefined {
	const list = country ? LISTS[country.toUpperCase()] : undefined;
	return list?.map(([code = "", name = ""]) => ({ code, name }));
}

/** The entry of the country's list `region` names, by its code, its name or another name for it. */
export function regionEntry(region: string, country: string | undefined): Region | undefined {
	const list = country ? LISTS[country.toUpperCase()] : undefined;
	const k = key(region);
	const hit = k ? list?.find((names) => names.some((n) => key(n) === k)) : undefined;
	return hit ? { code: hit[0] ?? "", name: hit[1] ?? "" } : undefined;
}

/** `region` as stored, then its code and its name where the country has a list. */
export function regionCandidates(region: string, country: string | undefined): string[] {
	const list = country ? LISTS[country.toUpperCase()] : undefined;
	const k = key(region);
	const hit = k ? list?.find((names) => names.some((n) => key(n) === k)) : undefined;
	if (!hit) return [region];
	const [code = "", name = ""] = hit;
	return [...new Set([region, code, name])];
}
