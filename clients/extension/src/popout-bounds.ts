// Firefox keeps one saved size and position for all of its windows, and a pop-out writes its own
// there whenever it moves or resizes, so the next window Firefox opened came up pop-out sized
// (#225). The pop-out reports each change (POPOUT_BOUNDS_CHANGED), so the background can put a
// window that opens at its size back. Once its bounds stop changing, it asks the background to
// have a normal window save its own again (POPOUT_BOUNDS_SETTLED).

/** Past Firefox's half-second delay before it saves a window's bounds. */
const SETTLE_MS = 1_500;
/** There is no event for a window moving, so its position is polled, often enough that a resize
 * is reported before a person can close the window. */
const POLL_MS = 200;

type Bounds = Pick<Window, "screenX" | "screenY" | "outerWidth" | "outerHeight">;

/** Call `changed` now and after each change to the bounds of `win`, and `settled` once they stop
 * changing. Returns a stop function. */
export function watchPopoutBounds(
	win: Bounds,
	changed: () => void,
	settled: () => void,
): () => void {
	const read = () => `${win.screenX},${win.screenY},${win.outerWidth},${win.outerHeight}`;
	let last = read();
	// The bounds the background sets right after creating the window count too.
	changed();
	let timer = setTimeout(settled, SETTLE_MS);
	const poll = setInterval(() => {
		const now = read();
		if (now === last) return;
		last = now;
		changed();
		clearTimeout(timer);
		timer = setTimeout(settled, SETTLE_MS);
	}, POLL_MS);
	return () => {
		clearInterval(poll);
		clearTimeout(timer);
	};
}
