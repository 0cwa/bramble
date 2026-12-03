import { html } from "../template";

/** Shadow-renderer last line of an identity menu (twin of autofill-ui.ts's fillsRow): which kinds of
 *  detail a pick sends to the page. Not a row: it takes no keys and no clicks. */
export const dropdownFills = (text: string): string =>
	html`<div class="tp-fills" id="tp-fills-note" role="note">${text}</div>`;
