// Which fields on a page ask about a person, which of them one pick fills, and whether that
// section is asking about the person at all. See docs/identities.md, "Detecting an identity form".

import type { DetailKind, IdentitySlot } from "@core/identity/slots";
import { type AutocompleteToken, parseAutocomplete } from "./autocomplete-token";
import {
	closestAcrossShadow,
	deepQueryAll,
	type FormField,
	isOffscreen,
	isVisibleCss,
	type PageFieldModel,
	type PageScan,
	pageUsesShadowDom,
} from "./detection";
import { fieldWords, isPrefixWord, ownWords } from "./field-words";
import { foldText, IDENTITY_TERMS, longestMatch } from "./identity-terms";
import { inferLabel } from "./nearby-text";
import { isCurrentPassword } from "./signup-detect";

export interface IdentityField {
	el: FormField;
	slot: IdentitySlot;
	/** Came from a token, an email or tel type, or a strong term. */
	strong: boolean;
}

/** The fields one pick fills. Only sections that pass the gate are returned. */
export interface IdentitySection {
	fields: IdentityField[];
	mode?: "shipping" | "billing";
}

export interface FieldSlot {
	slot: IdentitySlot;
	strong: boolean;
	token?: AutocompleteToken;
}

/** The kind of detail a slot holds, as core's identity/slots.ts has it; the content script can't
 *  import core at run time, and a test keeps the two in step. */
export function detailKind(slot: IdentitySlot): DetailKind {
	const family = slot.split(".")[0];
	if (family === "name" || family === "email" || family === "phone" || family === "company")
		return family;
	return family === "birthday" ? "birthday" : "address";
}

/** What the gate counts a slot as: each name part on its own, every other slot by its family. */
export function gateKey(slot: IdentitySlot): string {
	return slot.startsWith("name.") ? slot : (slot.split(".")[0] ?? slot);
}

/** What a field's own reading found, before its neighbours have a say. */
interface Reading extends FieldSlot {
	/** The term was one of the weak ones, which need context. */
	weak?: "name" | "first" | "last" | "title" | "postal" | "number" | "other";
	/** A select's options say what it is. */
	shape?: SelectShape;
}

type SelectShape = "day" | "month" | "pastYear" | "futureYear" | "honorific" | "country" | "region";

const TOKEN_SLOTS: Record<string, IdentitySlot> = {
	name: "name.full",
	"honorific-prefix": "name.title",
	"given-name": "name.first",
	"additional-name": "name.middle",
	"family-name": "name.last",
	email: "email",
	tel: "phone",
	"tel-country-code": "phone.countryCode",
	"tel-national": "phone.national",
	"tel-area-code": "phone.areaCode",
	"tel-local": "phone.local",
	"tel-local-prefix": "phone.localPrefix",
	"tel-local-suffix": "phone.localSuffix",
	"tel-extension": "phone.extension",
	organization: "company",
	"street-address": "street",
	"address-line1": "street.line1",
	"address-line2": "street.line2",
	"address-line3": "street.line3",
	"address-level2": "city",
	"address-level1": "region",
	"postal-code": "postal",
	country: "country",
	"country-name": "country",
	bday: "birthday",
	"bday-day": "birthday.day",
	"bday-month": "birthday.month",
	"bday-year": "birthday.year",
};

/** Lexicon families in the order a tie goes to. */
const FAMILIES: IdentitySlot[] = [
	"email",
	"phone.countryCode",
	"phone.areaCode",
	"phone.extension",
	"phone",
	"name.first",
	"name.middle",
	"name.last",
	"name.full",
	"name.title",
	"company",
	"street.line2",
	"street.line3",
	"street.number",
	"street.name",
	"street",
	"city",
	"region",
	"postal",
	"country",
	"birthday",
];

const TEXT_TYPES = new Set(["", "text", "email", "tel", "number", "date"]);

/** A control identity detection reads at all. */
function isCandidate(el: FormField): boolean {
	if (el.disabled) return false;
	if (el instanceof HTMLInputElement) {
		if (el.readOnly || !TEXT_TYPES.has(el.type)) return false;
	}
	if (closestAcrossShadow(el, "[role=search]") !== null) return false;
	// A box hidden from people (Shopify's autofill honeypots) is no one's to fill; a select a
	// dropdown widget hid and drew its own control over is still the field.
	const hidden = closestAcrossShadow(el, '[aria-hidden="true"]');
	return hidden === null || (hidden === el && selectWidget(el) !== null);
}

const WIDGET = '[role="combobox"], .select2-container, .chosen-container';

/** The control a dropdown widget (Select2, Chosen) drew beside a select it hid, or null. The widget
 *  follows the select's change event, so writing the select is how it is filled. */
export function selectWidget(el: Element): Element | null {
	if (!(el instanceof HTMLSelectElement)) return null;
	// Hidden the way the widgets hide it: out of the tab order or the accessibility tree.
	if (el.tabIndex !== -1 && el.getAttribute("aria-hidden") !== "true") return null;
	for (const sibling of [el.nextElementSibling, el.previousElementSibling]) {
		if (sibling && (sibling.matches(WIDGET) || sibling.querySelector('[role="combobox"]')))
			return sibling;
	}
	return null;
}

/** On screen for real: not parked off it and at least 10 pixels square, a dropdown widget's select
 *  judged by its widget. A box with no layout at all (a test document) can't be judged and counts. */
function laidOut(el: FormField): boolean {
	const shown = el instanceof HTMLSelectElement ? (selectWidget(el) ?? el) : el;
	const r = shown.getBoundingClientRect();
	if (r.width === 0 && r.height === 0) return true;
	return r.width >= 10 && r.height >= 10 && !isOffscreen(shown);
}

/** Where a field's words come from, most telling first: the label people read, the hints in the
 *  field (placeholder, aria-label, title), the text beside an unlabelled field, the last segment
 *  of its name and id, and the whole name and id, whose container segments
 *  (`BillingAddress$_firstName`) can mislead. */
interface Sources {
	label: string;
	hint: string;
	/** The name's last segment, then the id's. */
	own: [string, string];
	/** The text beside a field with no label and no hint. */
	nearby: string;
	path: string;
}

function sourcesOf(el: FormField, scan: PageScan): Sources {
	const hint = foldText(
		[
			el.getAttribute("placeholder") ?? "",
			el.getAttribute("aria-label") ?? "",
			el.getAttribute("title") ?? "",
		].join(" "),
	);
	const label = foldText(scan.label(el));
	return {
		label,
		hint,
		own: ownWords(el),
		nearby: label || hint ? "" : foldText(inferLabel(el)),
		path: fieldWords(el),
	};
}

/** The texts people wrote for the field, which vetoes and the recipient rule read. */
const humanTexts = (s: Sources) => [s.label, s.hint, ...s.own, s.nearby].filter(Boolean);

// Marks a form puts beside a label: "Name (required)", "Nombre(s)".
const FILLER = new Set([
	"required",
	"optional",
	"s",
	"obligatorio",
	"opcional",
	"obligatoire",
	"facultatif",
	"pflichtfeld",
	"erforderlich",
	"obbligatorio",
	"facoltativo",
	"obrigatorio",
	"必須",
	"任意",
	"필수",
	"선택",
]);

/** A text without its billing or shipping word, its required mark and its numbers. */
const standalone = (text: string) =>
	text
		.split(" ")
		.filter((w) => w && !FILLER.has(w) && !isPrefixWord(w) && !/^\d+$/.test(w))
		.join(" ");

interface Match {
	slot: IdentitySlot;
	length: number;
	strong: boolean;
}

const WEAK_KIND: Partial<Record<IdentitySlot, Reading["weak"]>> = {
	"name.full": "name",
	"name.first": "first",
	"name.last": "last",
	"name.title": "title",
	postal: "postal",
	"street.number": "number",
};

/** The family the sources name: the first source with a strong term, its longest; else the
 *  first with a weak one, the path aside. A family a human text vetoes is out. */
function bestFamily(sources: Sources): Match | null {
	const human = humanTexts(sources);
	const vetoed = new Set(
		FAMILIES.filter((slot) => human.some((t) => IDENTITY_TERMS[slot]?.negative?.test(t) === true)),
	);
	const inSource = (text: string, strong: boolean, exact: boolean): Match | null => {
		let best: Match | null = null;
		for (const slot of FAMILIES) {
			const terms = IDENTITY_TERMS[slot];
			if (!terms || vetoed.has(slot)) continue;
			const length = strong
				? Math.max(
						exact && terms.exact.has(text) ? text.length + 100 : 0,
						longestMatch(terms.strong, text),
					)
				: longestMatch(terms.weak, text);
			// A phone's part ("phone ext") is more telling than the phone, however short its word.
			const keepsPart = slot === "phone" && best?.slot.startsWith("phone.") === true;
			if (length > (best?.length ?? 0) && !keepsPart) best = { slot, length, strong };
		}
		return best;
	};
	// A whole-label term ("No", "MI") is as telling as a whole name or id, but not a one-letter one.
	const strongSources: [string, boolean][] = [
		[sources.label, true],
		[sources.hint, true],
		[sources.nearby, true],
		...sources.own.map((t): [string, boolean] => [t, t.length >= 2]),
	];
	for (const [text, whole] of strongSources) {
		const found = text ? inSource(text, true, whole) : null;
		if (found) return found;
	}
	// A weak term ("Name", "First") is only ever the whole text.
	for (const text of human) {
		const alone = standalone(text);
		const found = alone ? inSource(alone, false, false) : null;
		if (found && found.length === alone.length) return found;
	}
	// The containers' words, for a field with no label of its own.
	return sources.path && !sources.label ? inSource(sources.path, true, false) : null;
}

/** How strongly the human texts say "not about this person": a username, someone else. */
function notIdentity(texts: readonly string[]): number {
	const terms = IDENTITY_TERMS.notIdentity;
	const gift = IDENTITY_TERMS.gift;
	let longest = 0;
	for (const text of texts) {
		longest = Math.max(
			longest,
			longestMatch(terms?.strong ?? null, text),
			terms?.exact.has(text) ? text.length + 100 : 0,
			longestMatch(gift?.strong ?? null, text),
		);
	}
	return longest;
}

const matches = (slot: string, texts: readonly string[]) => {
	const terms = IDENTITY_TERMS[slot];
	return texts.some((t) => terms?.strong?.test(t) === true || terms?.exact.has(t) === true);
};

const HONORIFIC_RE =
	/^(mr|mrs|ms|miss|mx|dr|prof|sir|madam|herr|frau|m|mme|mlle|sr|sra|srta|sig|sig ra|dott|dottssa)$/;

// A few country names and codes, and a few provinces and states, enough to tell a list of them.
const COUNTRY_SAMPLE = [
	"US",
	"CA",
	"GB",
	"DE",
	"FR",
	"JP",
	"MX",
	"IN",
	"AU",
	"BR",
	"IT",
	"ES",
	"CN",
	"NL",
];
const REGION_SAMPLE = new Set(
	[
		"on",
		"ontario",
		"qc",
		"quebec",
		"bc",
		"british columbia",
		"ab",
		"alberta",
		"ca",
		"california",
		"ny",
		"new york",
		"tx",
		"texas",
		"fl",
		"florida",
		"wa",
		"washington",
		"nsw",
		"new south wales",
		"vic",
		"victoria",
		"qld",
		"queensland",
	].map((s) => s),
);

function monthNames(lang: string): Set<string> {
	const out = new Set<string>();
	for (const locale of [lang, "en"]) {
		for (const style of ["long", "short"] as const) {
			try {
				const format = new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" });
				for (let m = 0; m < 12; m++)
					out.add(foldText(format.format(new Date(Date.UTC(2020, m, 1)))));
			} catch {
				// An unusable page language: English alone.
			}
		}
	}
	return out;
}

/** What a select's options say it is, or undefined. */
function selectShape(el: HTMLSelectElement): SelectShape | undefined {
	const options = Array.from(el.options).filter((o) => o.value !== "" || o.text.trim() !== "");
	const texts = options.map((o) => foldText(o.text));
	const values = options.map((o) => o.value.trim());
	if (options.length >= 2 && options.length <= 15) {
		const honorifics = texts.filter((t) => HONORIFIC_RE.test(t)).length;
		if (honorifics >= 2) return "honorific";
	}
	const numbers = texts.map((t) => Number(t)).filter((n) => Number.isInteger(n));
	const thisYear = new Date().getFullYear();
	const years = numbers.filter((n) => n >= 1880 && n <= thisYear + 30);
	if (years.length >= 10) {
		const max = Math.max(...years);
		const min = Math.min(...years);
		if (max <= thisYear && min <= thisYear - 50) return "pastYear";
		if (min >= thisYear - 1) return "futureYear";
	}
	if (numbers.filter((n) => n >= 1 && n <= 31).length >= 28 && numbers.length <= 33) return "day";
	const months = monthNames(el.ownerDocument.documentElement.lang || "en");
	if (texts.filter((t) => months.has(t)).length >= 12) return "month";
	if (options.length >= 20) {
		const names = new Set<string>();
		for (const lang of [el.ownerDocument.documentElement.lang || "en", "en"]) {
			try {
				const dn = new Intl.DisplayNames([lang], { type: "region" });
				for (const code of COUNTRY_SAMPLE) names.add(foldText(dn.of(code) ?? ""));
			} catch {
				// An unusable page language: English alone.
			}
		}
		const named = texts.filter((t) => names.has(t)).length;
		const coded = values.filter((v) => COUNTRY_SAMPLE.includes(v.toUpperCase())).length;
		if (named >= 5 || coded >= 5) return "country";
	}
	if (options.length >= 8) {
		const regions = options.filter(
			(o) => REGION_SAMPLE.has(foldText(o.text)) || REGION_SAMPLE.has(foldText(o.value)),
		).length;
		if (regions >= 3) return "region";
	}
	return undefined;
}

const SHAPE_SLOTS: Partial<Record<SelectShape, IdentitySlot>> = {
	honorific: "name.title",
	country: "country",
	region: "region",
};

/** One field's reading on its own: token, type, options, words, then the nearest text. */
export function classifyField(el: FormField, scan: PageScan): FieldSlot | null {
	return readField(el, scan);
}

/** `cards` collects the fields that read as a card's. */
function readField(el: FormField, scan: PageScan, cards?: Set<Element>): Reading | null {
	if (!isCandidate(el)) return null;
	const token = parseAutocomplete(el.getAttribute("autocomplete"));
	const shape = el instanceof HTMLSelectElement ? selectShape(el) : undefined;
	if (token) {
		const slot = TOKEN_SLOTS[token.field];
		// A token names a field this build leaves alone (a username, a card): nothing else claims it.
		if (!slot) {
			if (token.field.startsWith("cc-")) cards?.add(el);
			return null;
		}
		// An email or phone token on a dropdown contradicts the element (a calling-code list aside);
		// read it without the token.
		const contradicts =
			el instanceof HTMLSelectElement &&
			(slot === "email" || (slot.startsWith("phone") && slot !== "phone.countryCode"));
		if (!contradicts) return { slot, strong: true, token, shape };
	}

	const sources = sourcesOf(el, scan);
	const found = bestFamily(sources);
	const human = humanTexts(sources);
	// A card's fields are the card's, whatever else their words say. A list of countries, regions
	// or titles is that list, whatever its id says.
	const namesCard = (t: string) => IDENTITY_TERMS.card?.strong?.test(t) === true;
	const listed = shape === "country" || shape === "region" || shape === "honorific";
	if (!listed && human.some(namesCard)) {
		// Only words people read make it a card for its neighbours; a gift card has no holder.
		const read = [sources.label, sources.hint, sources.nearby];
		if (read.some((t) => namesCard(t) && IDENTITY_TERMS.gift?.strong?.test(t) !== true))
			cards?.add(el);
		return null;
	}
	// A name's reading (furigana, kana, phonetic) is never filled: an identity has no readings.
	const reading = IDENTITY_TERMS.reading;
	if (human.some((t) => reading?.strong?.test(t) === true || reading?.exact.has(t) === true))
		return null;
	const vetoed = notIdentity(human);
	const recipient = Math.max(
		0,
		...[sources.label, sources.hint, sources.nearby].map((t) =>
			longestMatch(IDENTITY_TERMS.recipient?.strong ?? null, t),
		),
	);
	const texts = human;

	const type = el instanceof HTMLInputElement ? el.type : "";
	if (type === "email" && vetoed === 0) {
		return { slot: matches("email.confirm", texts) ? "email.confirm" : "email", strong: true };
	}
	// A tel box is a phone unless its words name something else: a ZIP code on a number pad.
	const namesOther = found?.strong === true && !found.slot.startsWith("phone");
	// What people read on it ("Verification code", "PIN", "Account number") decides a tel box
	// that says anything at all; a box with no words, or only a number's shape, is a phone.
	const worded = [sources.label, sources.hint, sources.nearby].some((text) => /\p{L}/u.test(text));
	const telIsPhone = !worded || found?.slot.startsWith("phone") === true;
	if (type === "tel" && vetoed === 0 && !namesOther && telIsPhone) {
		const part = found?.slot.startsWith("phone.") ? found.slot : "phone";
		return { slot: part, strong: true };
	}
	const shapeSlot = shape ? SHAPE_SLOTS[shape] : undefined;
	if (shapeSlot && vetoed < (found?.length ?? 0) + 1)
		return { slot: shapeSlot, strong: true, shape };

	if (recipient > 0 && recipient >= (found?.length ?? 0) && vetoed < recipient) {
		const phone = found?.slot === "phone";
		return { slot: phone ? "phone" : "name.full", strong: true };
	}
	if (!found || vetoed >= found.length) {
		return shape ? { slot: "birthday", strong: false, shape, weak: "other" } : null;
	}
	if (type === "date" && found.slot !== "birthday") return null;
	let slot = found.slot;
	if (slot === "email" && matches("email.confirm", texts)) slot = "email.confirm";
	if (slot === "name.middle") {
		const initial =
			(el instanceof HTMLInputElement && el.maxLength === 1) ||
			texts.some((t) => /\binitial\b|^m ?i$/.test(t));
		if (initial) slot = "name.middleInitial";
	}
	// "Address 1", "주소 2", "ShipStreet2": a street box numbered at the end of its words. There's
	// no fourth line to fill.
	if (slot === "street") {
		const ends = [sources.label, ...sources.own].map((t) => /(?:^|\D)([1-9])$/.exec(t)?.[1]);
		const line = ends.find(Boolean);
		if (line && Number(line) > 3) return null;
		if (line) slot = `street.line${line}` as IdentitySlot;
	}
	return {
		slot,
		strong: found.strong,
		shape,
		weak: found.strong ? undefined : (WEAK_KIND[slot] ?? "other"),
	};
}

const order = (a: Element, b: Element) =>
	a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

const formOf = (el: Element): Element | Document =>
	closestAcrossShadow(el, "form") ?? el.ownerDocument;

/** Every identity field on the page with its slot, after its neighbours have had their say.
 *  `knownCards` are the fields the card detector already holds. */
export function classifyFields(
	scan: PageScan,
	knownCards: readonly Element[] = [],
): Map<FormField, FieldSlot> {
	const cards = new Set<Element>(knownCards);
	const readings = new Map<FormField, Reading>();
	for (const el of scan.editable) {
		const reading = readField(el, scan, cards);
		if (reading) readings.set(el, reading);
	}
	// Selects and textareas are one native query on an ordinary page. Where shadow DOM makes every
	// query a walk of the tree, they wait until an input already reads as a person.
	if (readings.size === 0 && pageUsesShadowDom()) return new Map();
	const controls: FormField[] = [...scan.editable];
	for (const el of [...scan.selects(), ...scan.textareas()]) {
		const reading = readField(el, scan, cards);
		if (reading) readings.set(el, reading);
		controls.push(el);
	}
	controls.sort(order);

	const forms = new Map<Element | Document, FormField[]>();
	for (const el of controls) {
		if (!isCandidate(el)) continue;
		const form = formOf(el);
		forms.set(form, [...(forms.get(form) ?? []), el]);
	}
	const out = new Map<FormField, FieldSlot>();
	for (const fields of forms.values()) {
		const resolved = resolveForm(fields, readings);
		leaveCardholderToCard(fields, resolved, cards);
		for (const [el, reading] of resolved) out.set(el, reading);
	}
	return out;
}

/** The name boxes right before a card field are the cardholder's; the ones after a card's fields
 *  are its billing address's. It takes two card fields to make a card: one alone is a loyalty
 *  card number. */
function leaveCardholderToCard(
	fields: readonly FormField[],
	resolved: Map<FormField, FieldSlot>,
	cards: ReadonlySet<Element>,
): void {
	if (fields.filter((el) => cards.has(el)).length < 2) return;
	const seen = fields.filter((el) => cards.has(el) || resolved.has(el));
	const isName = (el: FormField | undefined) =>
		el !== undefined && resolved.get(el)?.slot.startsWith("name.") === true;
	seen.forEach((el, i) => {
		if (!cards.has(el)) return;
		for (let j = i - 1; isName(seen[j]); j--) resolved.delete(seen[j]!);
	});
}

/** The second pass over one form's fields, in document order. */
function resolveForm(
	fields: FormField[],
	readings: Map<FormField, Reading>,
): Map<FormField, FieldSlot> {
	const read = new Map<FormField, Reading>();
	for (const el of fields) {
		const r = readings.get(el);
		if (r) read.set(el, { ...r });
	}
	const slots = () => [...read.values()].map((r) => r.slot);
	const has = (slot: IdentitySlot) => slots().includes(slot);

	// A bare "Name" is the last name beside a first name, and the first name beside a last name.
	for (const r of read.values()) {
		if (r.weak !== "name") continue;
		if (has("name.first") && !has("name.last")) r.slot = "name.last";
		else if (has("name.last") && !has("name.first")) r.slot = "name.first";
	}
	// "First" and "Last" are names only beside each other.
	for (const [el, r] of read) {
		if (r.weak === "first" && !has("name.last")) read.delete(el);
		if (r.weak === "last" && !has("name.first")) read.delete(el);
	}
	// "Title" is an honorific only on a short box just before a name.
	fields.forEach((el, i) => {
		const r = read.get(el);
		if (r?.weak !== "title") return;
		const next = fields.slice(i + 1).find((f) => read.has(f));
		const short = el instanceof HTMLInputElement && el.maxLength > 0 && el.maxLength <= 10;
		if (!short || !next || !read.get(next)?.slot.startsWith("name.")) read.delete(el);
	});
	// Street boxes right after one another are its lines, in order.
	const lines: IdentitySlot[] = ["street.line1", "street.line2", "street.line3"];
	for (let i = 0; i < fields.length; i++) {
		const isStreet = (f: FormField | undefined) =>
			f !== undefined && read.get(f)?.slot === "street" && !(f instanceof HTMLTextAreaElement);
		if (!isStreet(fields[i]) || !isStreet(fields[i + 1])) continue;
		let n = 0;
		while (n < 3 && isStreet(fields[i + n])) {
			read.get(fields[i + n]!)!.slot = lines[n]!;
			n++;
		}
		i += n - 1;
	}
	// "Numero" alone is a house number only beside the street.
	fields.forEach((el, i) => {
		const r = read.get(el);
		if (r?.weak !== "number") return;
		const near = [fields[i - 1], fields[i + 1]].map((f) => (f ? read.get(f)?.slot : undefined));
		if (!near.some((slot) => slot?.startsWith("street"))) read.delete(el);
	});
	// One street box beside a line 2 is line 1.
	if (has("street.line2") || has("street.line3")) {
		for (const [el, r] of read) {
			if (r.slot === "street" && !(el instanceof HTMLTextAreaElement)) r.slot = "street.line1";
		}
	}
	// A street box beside its own house number box takes the street's name alone.
	fields.forEach((el, i) => {
		const r = read.get(el);
		if (r?.slot !== "street" && r?.slot !== "street.line1") return;
		const near = [fields[i - 1], fields[i + 1]].map((f) => (f ? read.get(f)?.slot : undefined));
		if (near.includes("street.number")) r.slot = "street.name";
	});
	// Two last names side by side are the first and second surname.
	for (let i = 0; i + 1 < fields.length; i++) {
		const a = read.get(fields[i]!);
		const b = read.get(fields[i + 1]!);
		if (a?.slot === "name.last" && b?.slot === "name.last") {
			a.slot = "name.last1";
			b.slot = "name.last2";
		}
	}
	resolveRuns(fields, read);

	// Weak terms need a strong field beside them; a weak postal code, an address one.
	const strong = [...read.values()].some((r) => r.strong);
	const address = [...read.values()].some(
		(r) => r.strong && /^(street|city|region|country)/.test(r.slot),
	);
	for (const [el, r] of read) {
		if (r.strong) continue;
		if (!strong || (r.weak === "postal" && !address)) read.delete(el);
	}
	const out = new Map<FormField, FieldSlot>();
	for (const [el, r] of read) {
		out.set(
			el,
			r.token
				? { slot: r.slot, strong: r.strong, token: r.token }
				: { slot: r.slot, strong: r.strong },
		);
	}
	return out;
}

const maxLength = (el: FormField) => (el instanceof HTMLInputElement ? el.maxLength : -1);

/** Phone, postal code and birthday split across boxes. */
function resolveRuns(fields: FormField[], read: Map<FormField, Reading>): void {
	for (let i = 0; i < fields.length; i++) {
		const el = fields[i]!;
		const r = read.get(el);
		if (!r) continue;
		// A North American number in three boxes: 3, 3, 4.
		if ((r.slot === "phone" || r.slot === "phone.areaCode") && maxLength(el) === 3) {
			const [b, c] = [fields[i + 1], fields[i + 2]];
			if (b && c && maxLength(b) === 3 && maxLength(c) === 4) {
				read.set(el, { ...r, slot: "phone.areaCode", strong: true });
				read.set(b, { slot: "phone.localPrefix", strong: true });
				read.set(c, { slot: "phone.localSuffix", strong: true });
				i += 2;
				continue;
			}
			if (b && (maxLength(b) === 7 || maxLength(b) === 8)) {
				read.set(el, { ...r, slot: "phone.areaCode", strong: true });
				read.set(b, { slot: "phone.local", strong: true });
				i += 1;
				continue;
			}
		}
		// A postal code in two boxes.
		const next = fields[i + 1];
		if (r.slot === "postal" && next && read.get(next)?.slot === "postal") {
			r.slot = "postal.part1";
			read.get(next)!.slot = "postal.part2";
			i += 1;
		}
	}
	// A date of birth in day, month and year dropdowns, or one dropdown under a birth label.
	const parts: Partial<Record<SelectShape, IdentitySlot>> = {
		day: "birthday.day",
		month: "birthday.month",
		pastYear: "birthday.year",
	};
	const dated = fields.filter((el) => {
		const shape = read.get(el)?.shape;
		return shape === "day" || shape === "month" || shape === "pastYear";
	});
	const birthLabel = dated.some(
		(el) => read.get(el)?.slot === "birthday" && read.get(el)?.weak !== "other",
	);
	if (dated.length >= 3 || (dated.length > 0 && birthLabel)) {
		for (const el of dated) {
			const shape = read.get(el)!.shape!;
			read.set(el, { slot: parts[shape]!, strong: true, shape });
		}
	}
	for (const [el, r] of read) {
		if (r.weak === "other" && r.slot === "birthday" && !dated.includes(el)) read.delete(el);
	}
}

/** The page's identity sections that pass the gate: the fields one pick fills, grouped by form,
 *  then by section and shipping or billing token, then split where a slot repeats. Only rendered
 *  fields count. See docs/identities.md, "Sections". */
export function identitySections(
	scan: PageScan,
	model: Omit<PageFieldModel, "identity">,
): IdentitySection[] {
	// A card's fields are the card's, its cardholder name included, whatever the card form's gate says.
	const { number, name, expCombined, expMonth, expYear, cvv } = model.card;
	const card = [number, name, expCombined, expMonth, expYear, cvv].filter((el) => el !== null);
	const found = classifyFields(scan, card);
	for (const el of card) found.delete(el as FormField);
	// So are the one-time-code detector's boxes, unless their own words or token name another
	// detail outright: that detector also takes a five-digit ZIP box now and then, and a phone
	// number must never land in a code box.
	for (const el of model.otp) {
		const reading = found.get(el);
		if (!reading?.strong || reading.slot.startsWith("phone")) found.delete(el);
	}
	// A sign-in's username box is the login's, so it starts no section.
	const { username, password } = model.login;
	if (username && password && isCurrentPassword(password)) found.delete(username);

	const forms = new Map<Element | Document, [FormField, FieldSlot][]>();
	for (const entry of [...found].sort(([a], [b]) => order(a, b))) {
		if (!isVisibleCss(entry[0]) || !laidOut(entry[0])) continue;
		const form = formOf(entry[0]);
		forms.set(form, [...(forms.get(form) ?? []), entry]);
	}
	const out: IdentitySection[] = [];
	for (const [form, entries] of forms) {
		const sections = [...groupByToken(entries).values()].flatMap(splitAtRepeats);
		sections.forEach((section, i) => {
			const next = sections[i + 1]?.fields[0]?.el ?? null;
			if (passesGate(section, form, scan, next)) out.push(section);
		});
	}
	return out;
}

/** Fields grouped by their `section-*` and shipping or billing token. A field without one goes with
 *  the field before it, or with the first that has one. */
function groupByToken(entries: [FormField, FieldSlot][]): Map<string, [FormField, FieldSlot][]> {
	const keyOf = ([, f]: [FormField, FieldSlot]) =>
		f.token?.section || f.token?.mode
			? `${f.token.section ?? ""}|${f.token.mode ?? ""}`
			: undefined;
	let last = entries.map(keyOf).find((k) => k !== undefined) ?? "";
	const groups = new Map<string, [FormField, FieldSlot][]>();
	for (const entry of entries) {
		last = keyOf(entry) ?? last;
		groups.set(last, [...(groups.get(last) ?? []), entry]);
	}
	return groups;
}

/** What a slot counts as when it repeats: a second street or postal code is a second address. The
 *  lines of one street, the parts of one phone, postal code or birthday, emails and phones don't. */
function repeatKey(slot: IdentitySlot): string | null {
	if (/^(email|phone|birthday)/.test(slot)) return null;
	if (slot === "street.line2" || slot === "street.line3" || slot === "postal.part2") return null;
	if (slot === "street" || slot === "street.line1" || slot === "street.name") return "street";
	if (slot === "postal.part1") return "postal";
	return slot;
}

function splitAtRepeats(entries: [FormField, FieldSlot][]): IdentitySection[] {
	const sections: IdentitySection[] = [];
	let current: IdentityField[] = [];
	let seen = new Set<string>();
	let mode: IdentitySection["mode"];
	const close = () => {
		if (current.length > 0) sections.push(mode ? { fields: current, mode } : { fields: current });
	};
	for (const [el, f] of entries) {
		const key = repeatKey(f.slot);
		if (key && seen.has(key)) {
			close();
			current = [];
			seen = new Set();
			mode = undefined;
		}
		if (key) seen.add(key);
		mode ??= f.token?.mode;
		current.push({ el, slot: f.slot, strong: f.strong });
	}
	close();
	return sections;
}

const ADDRESS_FAMILIES = new Set(["street", "city", "region", "postal", "country"]);

/** Is the section asking about the person: two address slots, or three slots of any kind, one of
 *  them strong; never a sign-in, a search or a gift. `next` is the next section's first field. */
function passesGate(
	section: IdentitySection,
	form: Element | Document,
	scan: PageScan,
	next: Element | null,
): boolean {
	const { fields } = section;
	if (fields.length < 2 || !fields.some((f) => f.strong)) return false;
	const address = new Set(
		fields.map((f) => f.slot.split(".")[0]!).filter((family) => ADDRESS_FAMILIES.has(family)),
	);
	if (address.size < 2 && new Set(fields.map((f) => gateKey(f.slot))).size < 3) return false;
	if (hasSignIn(section, form)) return false;
	if (isSearchForm(form, scan)) return false;
	return !isGiftSection(section, form, scan, next);
}

/** A current password among the section's fields or right after its last one: a sign-in. One
 *  elsewhere on a page-wide form is another form's. */
function hasSignIn(section: IdentitySection, form: Element | Document): boolean {
	const controls = deepQueryAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
		"input, select, textarea",
		form,
	).filter(
		(c) =>
			(!(c instanceof HTMLInputElement) || TEXT_TYPES.has(c.type) || c.type === "password") &&
			isVisibleCss(c),
	);
	const first = controls.indexOf(section.fields[0]!.el);
	const last = controls.indexOf(section.fields.at(-1)!.el);
	return controls.some(
		(c, i) =>
			i > first &&
			i <= last + 1 &&
			c instanceof HTMLInputElement &&
			c.type === "password" &&
			isCurrentPassword(c),
	);
}

/** "search" as a word of `raw`: `storeSearchForm` and `/SearchResult.aspx`, not `research`. */
const saysSearch = (raw: string) =>
	/\bsearch\b/.test(
		raw
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			.replace(/[^a-zA-Z]+/g, " ")
			.toLowerCase(),
	);

/** A form for searching: its role, name or id says so, or the last segment of its action
 *  (`/StoreSearchCmd`, not `/flight-search/billinginfo`), or it has a search box that says so. A
 *  box only typed `search` isn't one: pages use the type for other boxes. */
function isSearchForm(form: Element | Document, scan: PageScan): boolean {
	if (!(form instanceof Element)) return false;
	const action =
		(form.getAttribute("action") ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? "";
	const says = [form.getAttribute("role"), form.getAttribute("name"), form.id, action];
	if (says.some((s) => saysSearch(s ?? ""))) return true;
	return [...form.querySelectorAll<HTMLInputElement>('input[type="search"]')].some(
		(box) =>
			saysSearch(
				`${box.name} ${box.id} ${box.placeholder} ${box.getAttribute("aria-label") ?? ""} ${scan.label(box)}`,
			) || box.name === "q",
	);
}

const namesGift = (text: string) => IDENTITY_TERMS.gift?.strong?.test(foldText(text)) === true;

/** Gift wording in the section's fields, its legend or the heading before it, or a gift message
 *  box between its first field and the next section's. */
function isGiftSection(
	section: IdentitySection,
	form: Element | Document,
	scan: PageScan,
	next: Element | null,
): boolean {
	const first = section.fields[0]!.el;
	const hints = (el: FormField) =>
		`${scan.label(el)} ${el.getAttribute("placeholder") ?? ""} ${el.getAttribute("aria-label") ?? ""}`;
	if (section.fields.some((f) => namesGift(hints(f.el)))) return true;
	const legend = first.closest("fieldset")?.querySelector(":scope > legend");
	if (legend && namesGift(legend.textContent ?? "")) return true;
	if (form instanceof Element) {
		const headings = [...form.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter(
			(h) => order(h, first) < 0,
		);
		const heading = headings.at(-1);
		if (heading && namesGift(heading.textContent ?? "")) return true;
	}
	return scan
		.textareas()
		.some(
			(box) =>
				formOf(box) === form &&
				order(first, box) < 0 &&
				(next === null || order(box, next) < 0) &&
				namesGift(`${hints(box)} ${box.getAttribute("name") ?? ""} ${box.id}`),
		);
}
