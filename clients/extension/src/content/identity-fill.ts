// Writes one identity into one form section: the country first, the region once the form has
// settled, the rest in document order, then a short second pass for fields the page empties or
// adds. The values come from the background, only for the details the section asks for. See
// docs/identities.md, "Filling a section".

import type { IdentityFillValues } from "@core/identity/fill-values";
import type { IdentitySlot } from "@core/identity/slots";
import { chooseOption } from "./choose-option";
import {
	closestAcrossShadow,
	type FormField,
	isOffscreen,
	isRendered,
	sectionOf,
} from "./detection";
import { getPageFields, invalidatePageFields } from "./field-model";
import { fillField } from "./fill";
import { fitValue } from "./fit-value";
import { type IdentityField, type IdentitySection, selectWidget } from "./identity-detect";
import { foldText } from "./identity-terms";

export interface IdentityFillReport {
	/** Fields written at least once. */
	written: number;
	/** Slots the identity has a value for that no form of fitted, or no option matched. */
	notFilled: IdentitySlot[];
}

const SETTLE_QUIET_MS = 100;
const SETTLE_MAX_MS = 1000;
const SECOND_PASS_MS = 1500;
const TICK_MS = 100;
/** A field the page empties is written once more, and no more. */
const MAX_WRITES = 2;

let generation = 0;
const stops = new Set<() => void>();

/** End a fill in progress: a lock, the page hidden or left, or the person taking over. */
export function cancelIdentityFill(): void {
	generation++;
	for (const stop of [...stops]) stop();
}

/** Resolves after `ms`, or at once when the fill is cancelled. */
function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		const stop = () => {
			clearTimeout(timer);
			stops.delete(stop);
			resolve();
		};
		const timer = setTimeout(stop, ms);
		stops.add(stop);
	});
}

/** Resolves once `root` has had no DOM change for 100 ms, after 1 s at most, or on cancel. */
function settle(root: Node): Promise<void> {
	return new Promise((resolve) => {
		const stop = () => {
			observer.disconnect();
			clearTimeout(quiet);
			clearTimeout(cap);
			stops.delete(stop);
			resolve();
		};
		const observer = new MutationObserver(() => {
			clearTimeout(quiet);
			quiet = setTimeout(stop, SETTLE_QUIET_MS);
		});
		let quiet = setTimeout(stop, SETTLE_QUIET_MS);
		const cap = setTimeout(stop, SETTLE_MAX_MS);
		observer.observe(root, {
			childList: true,
			subtree: true,
			attributes: true,
			characterData: true,
		});
		stops.add(stop);
	});
}

/** `lines` spread over `boxes` boxes, the last taking the rest joined with ", ": core's
 *  identity/street.ts fitLines, kept here because the content script imports no core code. */
function fitLines(lines: readonly string[], boxes: number): string[] {
	const out = Array.from({ length: boxes }, (_, i) => lines[i] ?? "");
	if (boxes > 0 && lines.length > boxes) out[boxes - 1] = lines.slice(boxes - 1).join(", ");
	return out;
}

interface Context {
	/** How many street line boxes the section has. */
	lineBoxes: number;
	/** A single phone box takes the national form. */
	nationalPhone: boolean;
	lang: string;
}

function contextOf(section: IdentitySection, values: IdentityFillValues): Context {
	const lines = section.fields.flatMap((f) => {
		const n = /^street\.line([123])$/.exec(f.slot)?.[1];
		return n ? [Number(n)] : [];
	});
	// The national form where the section asks for the calling code apart, or its country is the
	// identity's; the international form otherwise.
	const country = section.fields.find((f) => f.slot === "country")?.el;
	const shown =
		country instanceof HTMLSelectElement
			? [country.value, country.selectedOptions[0]?.text ?? ""]
			: country
				? [country.value]
				: [];
	const ours = new Set((values.country?.candidates ?? []).map(foldText));
	return {
		lineBoxes: lines.length > 0 ? Math.max(...lines) : 1,
		nationalPhone:
			section.fields.some((f) => f.slot === "phone.countryCode") ||
			shown.some((s) => s !== "" && ours.has(foldText(s))),
		lang: document.documentElement.lang || navigator.language || "en",
	};
}

/** A phone box inside a dial-code widget: a flag button or a code picker drawn before it. */
function inDialWidget(el: FormField): boolean {
	for (const sibling of el.parentElement?.children ?? []) {
		if (sibling === el) return false;
		if (
			sibling.matches('button, [role="combobox"], [class*="flag"]') ||
			sibling.querySelector('[class*="flag"]')
		) {
			return true;
		}
	}
	return false;
}

type DatePart = "y" | "m" | "d";

/** The order a date box's placeholder or pattern shows: "MM/DD/YYYY", "TT.MM.JJJJ", "JJ/MM/AAAA". */
function hintOrder(hint: string): DatePart[] | null {
	const year = /YYYY|JJJJ|AAAA/.exec(hint);
	if (!year) return null;
	const rest = `${hint.slice(0, year.index)}    ${hint.slice(year.index + 4)}`;
	const month = /MM/.exec(rest);
	const day = /DD|TT|JJ/.exec(rest);
	if (!month || !day) return null;
	const at: [DatePart, number][] = [
		["y", year.index],
		["m", month.index],
		["d", day.index],
	];
	return at.sort((a, b) => a[1] - b[1]).map(([part]) => part);
}

/** The page language's date order. */
function localeOrder(lang: string): DatePart[] {
	try {
		const order = new Intl.DateTimeFormat(lang)
			.formatToParts(new Date(Date.UTC(2000, 10, 22)))
			.flatMap((p): DatePart[] =>
				p.type === "year" ? ["y"] : p.type === "month" ? ["m"] : p.type === "day" ? ["d"] : [],
			);
		if (order.length === 3) return order;
	} catch {
		// An unusable page language: month first.
	}
	return ["m", "d", "y"];
}

function birthdayForms(el: FormField, iso: string, lang: string): string[] {
	if (el instanceof HTMLInputElement && el.type === "date") return [iso];
	const [y = "", m = "", d = ""] = iso.split("-");
	const placeholder = el.getAttribute("placeholder") ?? "";
	const order =
		hintOrder(`${placeholder} ${el.getAttribute("pattern") ?? ""}`.toUpperCase()) ??
		localeOrder(lang);
	const separator = /[./-]/.exec(placeholder)?.[0] ?? (order[0] === "y" ? "-" : "/");
	const part = { y, m, d };
	return [order.map((p) => part[p]).join(separator), iso];
}

/** A split postal box's share: the code's pieces where it has a space or hyphen, else by length. */
function postalPart(slot: IdentitySlot, el: FormField, code: string | undefined): string[] | null {
	if (!code) return null;
	const pieces = code.trim().split(/[\s-]+/);
	const value =
		pieces.length >= 2
			? slot === "postal.part1"
				? pieces[0]
				: pieces.slice(1).join("")
			: el instanceof HTMLSelectElement || el.maxLength <= 0
				? slot === "postal.part1"
					? code
					: ""
				: slot === "postal.part1"
					? code.slice(0, el.maxLength)
					: code.slice(-el.maxLength);
	return value ? [value] : null;
}

/** The forms of the identity's value for `slot`, best first; null when it holds nothing for it. */
function formsFor(
	slot: IdentitySlot,
	el: FormField,
	v: IdentityFillValues,
	ctx: Context,
): string[] | null {
	const one = (value: string | undefined) => (value ? [value] : null);
	const list = (values: readonly string[] | undefined) =>
		values && values.length > 0 ? [...values] : null;
	const lines = v.street?.lines;
	const birthday = v.birthday?.iso.split("-");
	switch (slot) {
		case "name.full":
			return one(v.name?.full);
		case "name.title":
			return list(v.name?.title);
		case "name.first":
			return one(v.name?.first);
		case "name.middle":
			return one(v.name?.middle);
		case "name.middleInitial":
			return one(v.name?.middle?.charAt(0));
		case "name.last":
			return one(v.name?.last);
		case "name.last1":
			return one(v.name?.last1);
		case "name.last2":
			return one(v.name?.last2);
		case "email":
		case "email.confirm":
			return one(v.email);
		case "company":
			return one(v.company);
		case "city":
			return one(v.city);
		case "region":
			return list(v.region);
		case "postal":
			return list(v.postal);
		case "postal.part1":
		case "postal.part2":
			return postalPart(slot, el, v.postal?.[0]);
		case "country": {
			const candidates = v.country?.candidates;
			if (!candidates?.length) return null;
			// A text box reads better with the name than the code; a list matches either.
			return el instanceof HTMLSelectElement || candidates.length <= 3
				? [...candidates]
				: [...candidates.slice(3), ...candidates.slice(0, 3)];
		}
		case "street":
			return lines?.length ? [lines.join(el instanceof HTMLTextAreaElement ? "\n" : ", ")] : null;
		case "street.line1":
		case "street.line2":
		case "street.line3":
			return lines?.length ? one(fitLines(lines, ctx.lineBoxes)[Number(slot.slice(-1)) - 1]) : null;
		case "street.name":
			return one(v.street?.name);
		case "street.number":
			return one(v.street?.number);
		case "phone": {
			const p = v.phone;
			if (!p) return null;
			return ctx.nationalPhone && !inDialWidget(el)
				? [...p.national, ...p.international]
				: [...p.international, ...p.national];
		}
		case "phone.national":
			return list(v.phone?.national);
		case "phone.countryCode":
			return list(v.phone?.countryCode);
		case "phone.areaCode":
			return one(v.phone?.areaCode);
		case "phone.local":
			return one(v.phone?.local);
		case "phone.localPrefix":
			return one(v.phone?.localPrefix);
		case "phone.localSuffix":
			return one(v.phone?.localSuffix);
		case "phone.extension":
			return one(v.phone?.extension);
		case "birthday":
			return v.birthday ? birthdayForms(el, v.birthday.iso, ctx.lang) : null;
		case "birthday.day":
			return birthday ? [birthday[2]!, String(Number(birthday[2]))] : null;
		case "birthday.month":
			return birthday
				? [
						birthday[1]!,
						String(Number(birthday[1])),
						...(el instanceof HTMLSelectElement ? (v.birthday?.monthNames ?? []) : []),
					]
				: null;
		case "birthday.year":
			return birthday ? [birthday[0]!, birthday[0]!.slice(2)] : null;
	}
}

/** Visible and real, not disabled or read-only, not typed into by the person (except the anchor).
 *  A select a dropdown widget drew over counts by the widget. */
function writable(el: FormField, anchor: Element, typed: WeakSet<Element>): boolean {
	if (el.disabled || (!(el instanceof HTMLSelectElement) && el.readOnly)) return false;
	if (el !== anchor && typed.has(el)) return false;
	const shown = el instanceof HTMLSelectElement ? (selectWidget(el) ?? el) : el;
	return isRendered(shown) && !isOffscreen(shown);
}

function isEmpty(el: FormField): boolean {
	return el instanceof HTMLSelectElement
		? el.value === "" || el.selectedIndex < 0
		: el.value === "";
}

/** Writes the first form the field takes; false when none does. */
function write(el: FormField, forms: string[]): boolean {
	if (el instanceof HTMLSelectElement) return chooseOption(el, forms);
	const value = fitValue(el, forms);
	if (value === null) return false;
	if (el.value !== value) fillField(el, value);
	return true;
}

/**
 * Fill `section` from `values`. The country goes first; once the form has settled, the section is
 * read again and the region and the rest are written. For 1.5 s after, a field the page empties or
 * adds is written once more, and a field asking for a detail the pick didn't fetch is asked for
 * through `fetchMore`, once per slot. Focus doesn't move.
 */
export async function fillIdentity(
	section: IdentitySection,
	values: IdentityFillValues,
	anchor: HTMLInputElement,
	typed: WeakSet<Element>,
	fetchMore: (slots: IdentitySlot[]) => Promise<IdentityFillValues | null>,
): Promise<IdentityFillReport> {
	cancelIdentityFill();
	const run = generation;
	const live = () => run === generation;
	let v = values;
	let current = section;
	const asked = new Set<IdentitySlot>(section.fields.map((f) => f.slot));
	const writes = new Map<FormField, number>();
	const tried = new Set<FormField>();
	const notFilled = new Set<IdentitySlot>();
	const root: Node = closestAcrossShadow(anchor, "form") ?? anchor.ownerDocument.body;
	const report = (): IdentityFillReport => ({ written: writes.size, notFilled: [...notFilled] });

	const put = (f: IdentityField): void => {
		tried.add(f.el);
		if (!writable(f.el, anchor, typed)) return;
		const forms = formsFor(f.slot, f.el, v, contextOf(current, v));
		if (!forms) return;
		if (write(f.el, forms)) {
			writes.set(f.el, (writes.get(f.el) ?? 0) + 1);
			notFilled.delete(f.slot);
		} else {
			notFilled.add(f.slot);
		}
	};
	const reread = (): void => {
		invalidatePageFields();
		current = sectionOf(getPageFields(), anchor) ?? current;
	};
	const fetchMissing = async (): Promise<void> => {
		const missing = [...new Set(current.fields.map((f) => f.slot))].filter(
			(slot) => !asked.has(slot),
		);
		if (missing.length === 0) return;
		for (const slot of missing) asked.add(slot);
		const more = await fetchMore(missing).catch(() => null);
		if (more && live()) v = { ...v, ...more };
	};

	// The country first: changing it often rebuilds the rest of the form.
	const countries = current.fields.filter((f) => f.slot === "country");
	for (const f of countries) put(f);
	if (countries.some((f) => writes.has(f.el))) {
		await settle(root);
		if (!live()) return report();
		reread();
		await fetchMissing();
		if (!live()) return report();
	}
	for (const f of current.fields) if (f.slot === "region") put(f);
	for (const f of current.fields) if (!tried.has(f.el)) put(f);

	// The second pass: a province list that arrives late, a field a change handler emptied.
	let mutated = false;
	const observer = new MutationObserver(() => {
		mutated = true;
	});
	observer.observe(root, { childList: true, subtree: true });
	try {
		for (let elapsed = 0; elapsed < SECOND_PASS_MS && live(); elapsed += TICK_MS) {
			await wait(TICK_MS);
			if (!live()) break;
			if (mutated) {
				mutated = false;
				reread();
				await fetchMissing();
				if (!live()) break;
			}
			for (const f of current.fields) {
				const count = writes.get(f.el) ?? 0;
				if (count >= MAX_WRITES) continue;
				if (count > 0 ? isEmpty(f.el) : !tried.has(f.el)) put(f);
			}
		}
	} finally {
		observer.disconnect();
	}
	return report();
}
