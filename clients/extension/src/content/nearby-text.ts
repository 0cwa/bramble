// The text a form puts beside a field that has no label, for detection's last text rung: the text
// just before it, the previous cell of a table row, the dt before a dd, or the parent's previous
// sibling. See docs/identities.md, "Reading one field".

const MAX_LENGTH = 60;
const FIELD = "input, select, textarea, button";

const textOf = (node: Node) => (node.textContent ?? "").replace(/\s+/g, " ").trim();
const short = (text: string) => (text.length <= MAX_LENGTH ? text : "");

function holdsField(node: Node): boolean {
	if (node.nodeType !== Node.ELEMENT_NODE) return false;
	const el = node as Element;
	return el.matches(FIELD) || el.querySelector(FIELD) !== null;
}

/** The text nearest before `el` that reads as its label, or "" when there is none. Never reaches
 *  past another field, and gives up on text too long to be a label. */
export function inferLabel(el: Element): string {
	for (let node = el.previousSibling; node; node = node.previousSibling) {
		if (holdsField(node)) return "";
		const text = textOf(node);
		if (text) return short(text);
	}
	const cell = el.parentElement?.closest("td, th");
	const previousCell = cell?.previousElementSibling;
	if (cell && previousCell && !holdsField(previousCell)) return short(textOf(previousCell));
	const dd = el.parentElement?.closest("dd");
	const dt = dd?.previousElementSibling;
	if (dt?.tagName === "DT") return short(textOf(dt));
	const before = el.parentElement?.previousElementSibling;
	if (before && !holdsField(before)) return short(textOf(before));
	return "";
}
