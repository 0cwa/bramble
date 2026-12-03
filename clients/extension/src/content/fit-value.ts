// The first form of a value a field takes, by its type, its maxlength and its pattern. A value is
// never cut short. See docs/identities.md, "Fitting a value to a field".

const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;
const NUMBER_RE = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fitsType(type: string, value: string): boolean {
	if (type === "email") return EMAIL_RE.test(value);
	if (type === "number") return NUMBER_RE.test(value);
	if (type === "date") return DATE_RE.test(value);
	return type !== "textarea" ? !value.includes("\n") : true;
}

/** The field's pattern as the browser tests it: whole, with the `v` flag. Null when absent or
 *  invalid, which the browser ignores too. */
function patternOf(el: HTMLInputElement | HTMLTextAreaElement): RegExp | null {
	const pattern = el instanceof HTMLInputElement ? el.getAttribute("pattern") : null;
	if (!pattern) return null;
	try {
		return new RegExp(`^(?:${pattern})$`, "v");
	} catch {
		return null;
	}
}

/** The first of `forms` the field takes, preferring one its pattern accepts; null when none fits. */
export function fitValue(
	el: HTMLInputElement | HTMLTextAreaElement,
	forms: readonly string[],
): string | null {
	const type = el instanceof HTMLInputElement ? el.type : "textarea";
	const max = el.maxLength > 0 ? el.maxLength : Number.POSITIVE_INFINITY;
	const fitting = forms.filter((form) => form.length <= max && fitsType(type, form));
	if (fitting.length === 0) return null;
	const pattern = patternOf(el);
	return (pattern && fitting.find((form) => pattern.test(form))) || fitting[0]!;
}
