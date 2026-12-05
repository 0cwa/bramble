// Styles for the closed shadow roots we put on pages.
//
// A page whose CSP `style-src` lacks 'unsafe-inline' blocks a `<style>` element a content script
// adds, inside a shadow root too: on Wagepoint's sign-in the mark drew its icon at full size and
// the save card came out as bare HTML. A constructed stylesheet is not subject to `style-src`, so
// it is used wherever the engine can adopt one, with a `<style>` element as the fallback.

const sheets = new Map<string, CSSStyleSheet>();

function sheetFor(css: string): CSSStyleSheet {
	let sheet = sheets.get(css);
	if (!sheet) {
		sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		sheets.set(css, sheet);
	}
	return sheet;
}

/** Give `root` the stylesheet `css`. Call it again after replacing the root's markup: adopted
 *  sheets stay, and the fallback `<style>` is put back if the markup dropped it. */
export function styleShadow(root: ShadowRoot, css: string): void {
	try {
		const sheet = sheetFor(css);
		root.adoptedStyleSheets = [sheet];
		if (root.adoptedStyleSheets[0] === sheet) return;
	} catch {
		// No constructed stylesheets in this engine.
	}
	// Not `:scope > style`: on a shadow root, `:scope` matches nothing.
	const current = [...root.children].find((el) => el.matches("style[data-bramble]"));
	if (current?.textContent === css) return;
	current?.remove();
	const style = document.createElement("style");
	style.dataset.bramble = "";
	style.textContent = css;
	root.prepend(style);
}
