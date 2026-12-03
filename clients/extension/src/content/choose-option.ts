// One chooser for every dropdown the extension writes: a card's expiry, an identity's country,
// region, title and birthday. See docs/identities.md, "Choosing an option".

import { foldText } from "./identity-terms";

const BUBBLES = { bubbles: true, composed: true } as const;

/** Sets a `<select>` via the native setter, so frameworks observe it as they do an input. */
function setNativeSelectValue(el: HTMLSelectElement, value: string): void {
	const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
	desc?.set?.call(el, value);
}

// "Select…", "-- Choose --", "Bitte wählen", "선택", "請選擇": an option asking for a choice.
const PLACEHOLDER_RE =
	/^(select|choose|please|pick|seleccion|selecion|selezion|choisi|bitte|wahl|auswahl|선택|選択|请选择|請選擇)/;

function isPlaceholder(option: HTMLOptionElement, index: number): boolean {
	if (option.disabled || option.value.trim() === "") return true;
	return (
		(index === 0 && foldText(option.text) === "") || PLACEHOLDER_RE.test(foldText(option.text))
	);
}

/** The text without what decorates a name: "(+1)", a flag, a dial code. */
const undecorated = (text: string) =>
	text
		.replace(/\([^)]*\)/g, " ")
		.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, " ")
		.replace(/\+\d[\d\s-]*/g, " ");

interface Option {
	el: HTMLOptionElement;
	value: string;
	text: string;
	bare: string;
	/** The text lower-cased with its accents dropped and its punctuation kept. */
	raw: string;
}

/** A value match stands only when the option's text agrees: it has no words to say otherwise, it
 *  is the value itself, or it names a candidate. A database id that happens to equal a country's
 *  ISO number, another country's region code and a month counted from zero all fail it. */
const agrees = (o: Option, wants: readonly string[]) =>
	!/\p{L}/u.test(o.text) ||
	o.text === o.value ||
	wants.some(
		(w) => o.text === w || o.bare === w || o.text.startsWith(`${w} `) || o.text.endsWith(` ${w}`),
	);

/** "Guinea-Bissau" starts with "Guinea" but isn't it. */
const hyphenated = (o: Option, want: string) =>
	o.raw.startsWith(`${want}-`) && /\p{L}/u.test(o.raw.charAt(want.length + 1));

/** Codes, then names, then names without their decorations, then names at the start as a word. */
const TIERS: ((option: Option, want: string, wants: readonly string[]) => boolean)[] = [
	(o, want, wants) => o.value === want && agrees(o, wants),
	(o, want) => o.text === want,
	(o, want) => o.bare === want,
	(o, want) => o.text.startsWith(`${want} `) && !hyphenated(o, want),
];

/**
 * Choose the one option that matches one of `candidates`, tier by tier, and report whether one
 * did. A tie is no match and a placeholder is never chosen: a select left alone reads as "not
 * filled", while a select holding the wrong option looks filled and isn't.
 */
export function chooseOption(el: HTMLSelectElement, candidates: readonly string[]): boolean {
	const wants = [...new Set(candidates.map(foldText).filter(Boolean))];
	if (wants.length === 0) return false;
	const options: Option[] = Array.from(el.options)
		.filter((option, i) => !isPlaceholder(option, i))
		.map((option) => ({
			el: option,
			value: foldText(option.value),
			text: foldText(option.text),
			bare: foldText(undecorated(option.text)),
			raw: option.text
				.toLowerCase()
				.normalize("NFD")
				.replace(/[\u0300-\u036f]/g, "")
				.trim(),
		}));
	for (const tier of TIERS) {
		const hits = new Set(
			options.filter((o) => wants.some((want) => tier(o, want, wants))).map((o) => o.el),
		);
		if (hits.size !== 1) continue;
		const [option] = hits;
		setNativeSelectValue(el, option!.value);
		el.dispatchEvent(new Event("input", BUBBLES));
		el.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}
	return false;
}

/** Back to the list's empty choice, when it has one. */
export function clearOption(el: HTMLSelectElement): boolean {
	if (![...el.options].some((o) => o.value === "")) return false;
	if (el.value === "") return true;
	setNativeSelectValue(el, "");
	el.dispatchEvent(new Event("input", BUBBLES));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return true;
}
