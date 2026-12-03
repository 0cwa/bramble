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
