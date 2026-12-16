import { useLingui } from "@lingui/react/macro";
import {
	type KeyboardEvent,
	type PointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

interface PointerDrag {
	from: number;
	to: number;
	dy: number;
}

/** How far the dragged row has to push into its neighbour to swap with it, at most: so a tall
 *  neighbour (a recovery codes field) swaps as easily as a short one. */
export const PUSH_PX = 24;

/**
 * Where a row dragged `dy` from `from` lands, among rows laid out at `rects` before the drag. Going
 * down, it passes each row its bottom edge has pushed PUSH_PX (or half the row, if shorter) into;
 * going up, the same with its top edge.
 */
export function dropIndex(
	rects: readonly { top: number; bottom: number }[],
	from: number,
	dy: number,
): number {
	const own = rects[from];
	if (!own) return from;
	const push = (r: { top: number; bottom: number }) => Math.min((r.bottom - r.top) / 2, PUSH_PX);
	let to = from;
	for (let i = from + 1; i < rects.length; i++) {
		const r = rects[i];
		if (!r || own.bottom + dy <= r.top + push(r)) break;
		to = i;
	}
	if (to !== from) return to;
	for (let i = from - 1; i >= 0; i--) {
		const r = rects[i];
		if (!r || own.top + dy >= r.bottom - push(r)) break;
		to = i;
	}
	return to;
}

/** How far a row moves aside while another, `height` tall, is dragged from `from` to `to`: up out
 *  of its way when it comes from above, down when it comes from below. */
export function shiftOf(index: number, from: number, to: number, height: number): number {
	if (from < to && index > from && index <= to) return -height;
	if (to < from && index >= to && index < from) return height;
	return 0;
}

/**
 * Reordering a list by a handle on each row: dragged with a pointer, or picked up with Space or
 * Enter, moved with the arrow keys, dropped with Space or Enter and put back with Escape. Rows are
 * the list element's children marked `data-sort-row`. `move` reorders the caller's list.
 */
export function useDragReorder(count: number, move: (from: number, to: number) => void) {
	const { t } = useLingui();
	const listRef = useRef<HTMLDivElement>(null);
	const handles = useRef(new Map<number, HTMLButtonElement>());
	const rects = useRef<DOMRect[]>([]);
	const startY = useRef(0);
	const [drag, setDrag] = useState<PointerDrag | null>(null);
	const [held, setHeld] = useState<{ from: number; at: number } | null>(null);
	const [announcement, setAnnouncement] = useState("");
	const refocus = useRef<number | null>(null);

	useEffect(() => {
		if (refocus.current === null) return;
		handles.current.get(refocus.current)?.focus();
		refocus.current = null;
	});

	const rows = () =>
		Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-sort-row]") ?? []);

	const moveHeld = useCallback(
		(by: number, name: string) => {
			if (!held) return;
			const to = Math.max(0, Math.min(count - 1, held.at + by));
			if (to === held.at) return;
			move(held.at, to);
			refocus.current = to;
			setHeld({ ...held, at: to });
			setAnnouncement(t`${name}, moved to position ${to + 1} of ${count}`);
		},
		[held, count, move, t],
	);

	const handleProps = (index: number, name: string) => ({
		ref: (el: HTMLButtonElement | null) => {
			if (el) handles.current.set(index, el);
			else handles.current.delete(index);
		},
		"aria-pressed": held?.at === index,
		onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
			if (e.button !== 0 || count < 2) return;
			e.preventDefault();
			e.currentTarget.setPointerCapture(e.pointerId);
			rects.current = rows().map((r) => r.getBoundingClientRect());
			startY.current = e.clientY;
			setDrag({ from: index, to: index, dy: 0 });
		},
		onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
			if (!drag) return;
			const dy = e.clientY - startY.current;
			setDrag({ from: drag.from, to: dropIndex(rects.current, drag.from, dy), dy });
		},
		onPointerUp: () => {
			if (drag && drag.to !== drag.from) move(drag.from, drag.to);
			setDrag(null);
		},
		onPointerCancel: () => setDrag(null),
		onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
			if (e.key === " " || e.key === "Enter") {
				e.preventDefault();
				if (held) {
					setHeld(null);
					setAnnouncement(t`${name}, dropped at position ${held.at + 1} of ${count}`);
				} else if (count > 1) {
					setHeld({ from: index, at: index });
					setAnnouncement(t`${name}, picked up. Use the arrow keys to move it.`);
				}
			} else if (held && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
				e.preventDefault();
				moveHeld(e.key === "ArrowUp" ? -1 : 1, name);
			} else if (held && e.key === "Escape") {
				e.preventDefault();
				if (held.at !== held.from) move(held.at, held.from);
				refocus.current = held.from;
				setHeld(null);
				setAnnouncement(t`${name}, put back at position ${held.from + 1}`);
			}
		},
		onBlur: () => {
			if (held && refocus.current === null) setHeld(null);
		},
	});

	return {
		listRef,
		handleProps,
		/** The row a pointer or the keyboard is moving. */
		lifted: drag?.from ?? held?.at ?? null,
		/** How far a row is drawn from its place: the dragged one follows the pointer, the ones it
		 *  passes move aside to show where it lands. */
		offsetOf: (index: number) => {
			if (!drag) return 0;
			if (index === drag.from) return drag.dy;
			return shiftOf(index, drag.from, drag.to, rects.current[drag.from]?.height ?? 0);
		},
		dragging: drag !== null,
		announcement,
	};
}
