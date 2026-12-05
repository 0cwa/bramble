import { type RefObject, useLayoutEffect, useState } from "react";

/** Space kept between the menu and its button, and between the menu and the edge it stops at. */
const GAP = 8;

interface Span {
	top: number;
	bottom: number;
}

/**
 * Whether the menu opens above its button: only when it doesn't fit below and does fit above. A
 * menu past the bottom of a scrolling list can be scrolled to and one past the top can't, so when
 * it fits neither way it stays below.
 */
export function placeMenu(anchor: Span, clip: Span, menuHeight: number): boolean {
	const below = clip.bottom - anchor.bottom - GAP;
	const above = anchor.top - clip.top - GAP;
	return menuHeight > below && menuHeight <= above;
}

/** The vertical span `el` can show a menu in: its nearest clipping ancestor, within the window. */
function clipOf(el: HTMLElement): Span {
	let top = 0;
	let bottom = window.innerHeight;
	for (let at = el.parentElement; at; at = at.parentElement) {
		if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(at).overflowY)) {
			const box = at.getBoundingClientRect();
			top = Math.max(top, box.top);
			bottom = Math.min(bottom, box.bottom);
			break;
		}
	}
	return { top, bottom };
}

/**
 * The classes that open an absolutely positioned menu on the side its scrolling list can show
 * (#323), scrolling the list to it when it fits neither side. Measured once the menu is in the DOM
 * and before it paints, so it never shows on the wrong side first.
 */
export function useMenuPlacement(
	open: boolean,
	anchor: RefObject<HTMLElement | null>,
	menu: RefObject<HTMLElement | null>,
): string {
	const [above, setAbove] = useState(false);
	useLayoutEffect(() => {
		const a = anchor.current;
		const m = menu.current;
		if (!open || !a || !m) {
			setAbove(false);
			return;
		}
		const clip = clipOf(a);
		const up = placeMenu(a.getBoundingClientRect(), clip, m.offsetHeight);
		setAbove(up);
		if (!up && m.getBoundingClientRect().bottom > clip.bottom)
			m.scrollIntoView?.({ block: "nearest" });
	}, [open, anchor, menu]);
	return above ? "bottom-full mb-2" : "mt-2";
}
