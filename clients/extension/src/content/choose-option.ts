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
}

/** Codes, then names, then names without their decorations, then names at the start as a word. */
const TIERS: ((option: Option, want: string) => boolean)[] = [
	(o, want) => o.value === want,
	(o, want) => o.text === want,
	(o, want) => o.bare === want,
	(o, want) => o.text.startsWith(`${want} `),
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
		}));
	for (const tier of TIERS) {
		const hits = new Set(
			options.filter((o) => wants.some((want) => tier(o, want))).map((o) => o.el),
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
