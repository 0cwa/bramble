/** The in-field mark's geometry for a field `fieldHeight` px tall, in page px.
 *
 * The berry grows with the field (16px on a small field, 28px at most), the button around it is
 * the click box, and the inset is the gap from the field's inline-end edge to that box: the same
 * space on the side as above and below the berry. The relayed menu collapses into the button's
 * centre and the click zones are its halves, so every caller takes the size from here. */
export function markMetrics(fieldHeight: number): { glyph: number; button: number; inset: number } {
	const glyph = Math.max(16, Math.min(28, Math.round(fieldHeight * 0.58)));
	// At least 24px, the smallest target WCAG 2.2 allows, however small the field.
	const button = Math.max(24, glyph + 6);
	const inset = Math.max(2, Math.round((fieldHeight - button) / 2));
	return { glyph, button, inset };
}

/** The parts of a field's computed style that say what is drawn at its ends. */
export interface FieldEndStyle {
	/** The field's border-box width. */
	width: number;
	rtl: boolean;
	paddingStart: number;
	paddingEnd: number;
	backgroundImage: string;
	backgroundRepeat: string;
	backgroundPositionX: string;
	backgroundSize: string;
	/** Edge draws its own password reveal button at the end of this field. */
	edgeReveal: boolean;
}

/** The first layer of a computed, comma-separated background list. */
const firstLayer = (value: string): string => (value.split(/,\s*(?![^(]*\))/)[0] ?? "").trim();

/**
 * How far in from the field's inline end something the page or the browser draws there reaches,
 * in px. A hit test finds a site's own button laid over the field, but not what the field draws
 * itself: an icon in its background, Edge's reveal button, or the room a site keeps clear in the
 * end padding for an icon of its own.
 */
export function reservedAtEnd(style: FieldEndStyle): number {
	let reserved = 0;
	// Text normally has the same padding both sides; much more at the end is room kept for an icon.
	if (style.paddingEnd >= style.paddingStart + 16) reserved = style.paddingEnd;
	if (style.edgeReveal) reserved = Math.max(reserved, style.paddingEnd + 26);
	const image = firstLayer(style.backgroundImage);
	if (image.startsWith("url(") && firstLayer(style.backgroundRepeat).startsWith("no-repeat")) {
		const size = /^([\d.]+)px/.exec(firstLayer(style.backgroundSize));
		const icon = size ? Number(size[1]) : 20;
		const x = firstLayer(style.backgroundPositionX);
		// From each physical edge, how far in the icon reaches.
		let fromRight = 0;
		let fromLeft = 0;
		const calc = /^calc\(100% - ([\d.]+)px\)$/.exec(x);
		const percent = /^([\d.]+)%$/.exec(x);
		const px = /^([\d.]+)px$/.exec(x);
		if (calc) fromRight = Number(calc[1]) + icon;
		else if (percent) {
			const p = Number(percent[1]) / 100;
			if (p >= 0.5) fromRight = (1 - p) * (style.width - icon) + icon;
			else fromLeft = p * (style.width - icon) + icon;
		} else if (px) {
			const left = Number(px[1]);
			if (left + icon / 2 > style.width / 2) fromRight = style.width - left;
			else fromLeft = left + icon;
		}
		const atEnd = style.rtl ? fromLeft : fromRight;
		if (atEnd > 0) reserved = Math.max(reserved, atEnd + 4);
	}
	// Round off float noise first: 5% of 280 is 14.000000000000002, not a pixel more.
	return Math.ceil(Math.round(reserved * 100) / 100);
}

/** The inset of the mark's first spot: its usual gap from the inline end, or past what the field
 *  reserves there. Clearing the reserve must still leave half the field, and 60px, for the text:
 *  on a narrow field the mark would otherwise sit mid-field, where a click meant for the text
 *  opens the menu. There it sits over the end, as covering the site's icon beats both. */
export function markBaseInset(width: number, height: number, reserved: number): number {
	const { inset, button } = markMetrics(height);
	const past = reserved + 2;
	const left = width - past - button;
	return reserved > 0 && left >= Math.max(60, width / 2) ? Math.max(inset, past) : inset;
}
