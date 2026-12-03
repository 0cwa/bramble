// The in-field Bramble mark, one-time hint and pick chip, in one closed
// shadow root pinned to the field. The mark opens the list; it never fills.

import { anchorIsLive } from "./detection";
import { hostOffset } from "./host-offset";
import { t } from "./i18n";
import { onTeardown } from "./lifecycle";
import { type FieldEndStyle, markBaseInset, markMetrics, reservedAtEnd } from "./mark";

let host: HTMLElement | null = null;
let root: ShadowRoot | null = null;
let markEl: HTMLButtonElement | null = null;
let countEl: HTMLElement | null = null;
let pickEl: HTMLElement | null = null;
let pickChipEl: HTMLElement | null = null;
let pickNameEl: HTMLElement | null = null;
let liveEl: HTMLElement | null = null;
let hintEl: HTMLElement | null = null;
let hintTextEl: HTMLElement | null = null;

let field: HTMLInputElement | null = null;
let visible = false;
let markAllowed = true;
let raf: number | null = null;
let lastTrackFrame = 0;
let trackingSuspended = false;
let pickAnim: Animation | null = null;
let pickTimer: ReturnType<typeof setTimeout> | null = null;
let hintTimer: ReturnType<typeof setTimeout> | null = null;
let openCb: ((field: HTMLInputElement) => void) | null = null;
let hintShownCb: (() => void) | null = null;

// The Bramble app icon (disc, ring, thorns) as a vector, so it can take the field's own ink. The
// count rides a badge at its bottom-right rather than inside the disc.
const BERRY_SVG = `<svg class="glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.73C13.22 3.73 14.42 3.33 14.78 3.45C15.14 3.57 15.87 4.59 16.86 5.31C17.85 6.03 19.05 6.41 19.27 6.72C19.5 7.02 19.49 8.28 19.86 9.44C20.24 10.6 20.99 11.62 20.99 12C20.99 12.38 20.24 13.4 19.86 14.56C19.49 15.72 19.5 16.98 19.27 17.28C19.05 17.59 17.85 17.97 16.86 18.69C15.87 19.41 15.14 20.43 14.78 20.55C14.42 20.67 13.22 20.27 12 20.27C10.78 20.27 9.58 20.67 9.22 20.55C8.86 20.43 8.13 19.41 7.14 18.69C6.15 17.97 4.95 17.59 4.73 17.28C4.5 16.98 4.51 15.72 4.14 14.56C3.76 13.4 3.01 12.38 3.01 12C3.01 11.62 3.76 10.6 4.14 9.44C4.51 8.28 4.5 7.02 4.73 6.72C4.95 6.41 6.15 6.03 7.14 5.31C8.13 4.59 8.86 3.57 9.22 3.45C9.58 3.33 10.78 3.73 12 3.73Z"/><path fill-rule="evenodd" d="M12 2.04C13.16 2.04 14.33 1.52 15.3 1.84C16.27 2.15 16.92 3.26 17.85 3.94C18.79 4.62 20.04 4.9 20.64 5.72C21.24 6.55 21.11 7.82 21.47 8.92C21.83 10.03 22.68 10.98 22.68 12C22.68 13.02 21.83 13.97 21.47 15.08C21.11 16.18 21.24 17.45 20.64 18.28C20.04 19.1 18.79 19.38 17.85 20.06C16.92 20.74 16.27 21.85 15.3 22.16C14.33 22.48 13.16 21.96 12 21.96C10.84 21.96 9.67 22.48 8.7 22.16C7.73 21.85 7.08 20.74 6.15 20.06C5.21 19.38 3.96 19.1 3.36 18.28C2.76 17.45 2.89 16.18 2.53 15.08C2.17 13.97 1.32 13.02 1.32 12C1.32 10.98 2.17 10.03 2.53 8.92C2.89 7.82 2.76 6.55 3.36 5.72C3.96 4.9 5.21 4.62 6.15 3.94C7.08 3.26 7.73 2.15 8.7 1.84C9.67 1.52 10.84 2.04 12 2.04ZM12 2.88C13.26 2.88 14.36 2.42 15.04 2.64C15.72 2.87 16.34 3.88 17.36 4.62C18.38 5.36 19.54 5.64 19.96 6.22C20.38 6.8 20.28 7.98 20.67 9.18C21.06 10.38 21.84 11.28 21.84 12C21.84 12.72 21.06 13.62 20.67 14.82C20.28 16.02 20.38 17.2 19.96 17.78C19.54 18.36 18.38 18.64 17.36 19.38C16.34 20.12 15.72 21.13 15.04 21.36C14.36 21.58 13.26 21.12 12 21.12C10.74 21.12 9.64 21.58 8.96 21.36C8.28 21.13 7.66 20.12 6.64 19.38C5.62 18.64 4.46 18.36 4.04 17.78C3.62 17.2 3.72 16.02 3.33 14.82C2.94 13.62 2.16 12.72 2.16 12C2.16 11.28 2.94 10.38 3.33 9.18C3.72 7.98 3.62 6.8 4.04 6.22C4.46 5.64 5.62 5.36 6.64 4.62C7.66 3.88 8.28 2.87 8.96 2.64C9.64 2.42 10.74 2.88 12 2.88Z"/><path d="M11.03 1.2L12 0.4L12.97 1.2ZM17.56 2.69L18.82 2.62L19.14 3.83ZM21.97 7.74L23.03 8.42L22.57 9.59ZM22.57 14.41L23.03 15.58L21.97 16.26ZM19.14 20.17L18.82 21.38L17.56 21.31ZM12.97 22.8L12 23.6L11.03 22.8ZM6.44 21.31L5.18 21.38L4.86 20.17ZM2.03 16.26L0.97 15.58L1.43 14.41ZM1.43 9.59L0.97 8.42L2.03 7.74ZM4.86 3.83L5.18 2.62L6.44 2.69Z"/></svg>`;

/** More than this and the badge shows "9+". */
const COUNT_MAX = 9;

// Edge draws its own reveal button at the end of a password field. It lives inside the input, so a
// hit test sees only the field there.
const IS_EDGE =
	(navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.some(
		(b) => b.brand === "Microsoft Edge",
	) === true;

function edgeRevealShown(target: HTMLInputElement): boolean {
	if (!IS_EDGE || target.type !== "password") return false;
	try {
		// A site can turn Edge's button off with `::-ms-reveal { display: none }`.
		return getComputedStyle(target, "::-ms-reveal").display !== "none";
	} catch {
		return true;
	}
}

function endStyle(target: HTMLInputElement, rect: DOMRect): FieldEndStyle {
	const cs = getComputedStyle(target);
	return {
		width: rect.width,
		rtl: cs.direction === "rtl",
		paddingStart: Number.parseFloat(cs.paddingInlineStart) || 0,
		paddingEnd: Number.parseFloat(cs.paddingInlineEnd) || 0,
		backgroundImage: cs.backgroundImage,
		backgroundRepeat: cs.backgroundRepeat,
		backgroundPositionX: cs.backgroundPositionX,
		backgroundSize: cs.backgroundSize,
		edgeReveal: edgeRevealShown(target),
	};
}

// Inline-end insets tried in order. The first sits the mark as far from the field's edge as from
// its top and bottom, or past what the field itself draws at its end (an icon in its background,
// Edge's reveal button, padding kept clear for a site's icon). The next two step past a site's
// reveal-password eye or clear button that appears once the field has a value. A site control
// under the mark would eat the click, which is what made the second pick on a filled Wells Fargo
// field do nothing.
function markInsets(target: HTMLInputElement, rect: DOMRect): number[] {
	const { button } = markMetrics(rect.height);
	const base = markBaseInset(rect.width, rect.height, reservedAtEnd(endStyle(target, rect)));
	return [base, base + button, base + 2 * button];
}

/** The first inner-end spot where nothing of the site's covers the mark's button. Probes the
 *  button's centre and four points near its edges, so a control over part of it counts too. */
function chooseInset(target: HTMLInputElement, rect: DOMRect): number {
	const root = target.getRootNode() as (Node & Partial<DocumentOrShadowRoot>) | undefined;
	const insets = markInsets(target, rect);
	const base = insets[0]!;
	if (!root || typeof root.elementFromPoint !== "function") return base;
	const { button } = markMetrics(rect.height);
	const rtl = getComputedStyle(target).direction === "rtl";
	const y = rect.top + rect.height / 2;
	const reach = button / 2 - 2;
	const free = (x: number, py: number): boolean => {
		if (py < 0 || x < 0 || x >= window.innerWidth || py >= window.innerHeight) return false;
		const top = root.elementFromPoint!(x, py);
		// The field itself, our own host, or a transparent wrapper around the field is free.
		return (
			!top || top === target || top === host || (top instanceof Element && top.contains(target))
		);
	};
	for (const inset of insets) {
		// The mark sits at the inline end, which is the left edge in an RTL field. Step inward
		// from that edge, not from the physical right one.
		const x = rtl ? rect.left + inset + button / 2 : rect.right - inset - button / 2;
		if (rtl ? x > rect.right - 4 : x < rect.left + 4) continue;
		// Points above and below stay inside the field: a label just over it is not in the way.
		const up = Math.max(rect.top + 2, y - reach);
		const down = Math.min(rect.bottom - 2, y + reach);
		const points: [number, number][] = [
			[x, y],
			[x - reach, y],
			[x + reach, y],
			[x, up],
			[x, down],
		];
		if (points.every(([px, py]) => free(px, py))) return inset;
	}
	return base;
}

const INSET_CHECK_MS = 150;
let insetCache: { field: HTMLInputElement; inset: number; at: number } | null = null;

function insetFor(target: HTMLInputElement, rect: DOMRect, refresh = true): number {
	const now = performance.now();
	if (
		insetCache &&
		insetCache.field === target &&
		(!refresh || now - insetCache.at < INSET_CHECK_MS)
	) {
		return insetCache.inset;
	}
	const inset = chooseInset(target, rect);
	insetCache = { field: target, inset, at: now };
	return inset;
}

const STYLE = `
	:host {
		all: initial;
		position: absolute;
		top: 0;
		left: 0;
		z-index: 2147483647;
		pointer-events: none;
		display: none;
		contain: layout style;
	}
	.wrap {
		position: relative;
		width: 100%;
		height: 100%;
		font-family: system-ui, sans-serif;
		--ease-out: cubic-bezier(0.23, 1, 0.32, 1);
		container-type: inline-size;
	}
	button { font-family: inherit; }
	.mark {
		position: absolute;
		inset-inline-end: var(--mark-inset, 8px);
		top: 50%;
		transform: translateY(-50%);
		width: var(--mark-size, 26px);
		height: var(--mark-size, 26px);
		padding: 0;
		border: 0;
		border-radius: 7px;
		background: transparent;
		display: grid;
		place-items: center;
		cursor: pointer;
		pointer-events: auto;
		color: var(--mark-ink, #4b5563);
		transition: transform 120ms var(--ease-out), background 120ms var(--ease-out);
		animation: tp-mark-in 0.14s var(--ease-out) both;
		-webkit-tap-highlight-color: transparent;
	}
	.mark:focus-visible { outline: none; }
	.mark:active { transform: translateY(-50%) scale(0.96); }
	.no-mark .mark { display: none; }
	.berry {
		position: relative;
		display: block;
		width: var(--glyph-size, 19px);
		height: var(--glyph-size, 19px);
	}
	.glyph {
		display: block;
		width: 100%;
		height: 100%;
	}
	@media (hover: hover) and (pointer: fine) {
		.mark:hover { background: color-mix(in oklab, currentColor 10%, transparent); }
	}
	/* The number of entries the field would list, on a badge at the icon's bottom-right. The ring
	   around it is the field's side of the ink, so it reads apart from the icon on any field. */
	.count {
		--badge: max(10px, calc(var(--glyph-size, 19px) * 0.5));
		position: absolute;
		right: -22%;
		bottom: -18%;
		box-sizing: border-box;
		min-width: var(--badge);
		height: var(--badge);
		padding: 0 calc(var(--badge) * 0.18);
		border-radius: 999px;
		display: grid;
		place-items: center;
		pointer-events: none;
		background: var(--mark-ink, #000);
		color: var(--mark-on-ink, #fff);
		box-shadow: 0 0 0 1.5px var(--mark-on-ink, #fff);
		font-size: calc(var(--badge) * 0.78);
		font-weight: 700;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.count:not([data-tp-text]) { display: none; }
	[data-tp-text]::before { content: attr(data-tp-text); }
	/* The entry name extends out of the mark, holds, then scrolls back into it. It sits to the
	   left of the berry, inside the field's inline end, not in a tooltip under the input. */
	.pick {
		position: absolute;
		inset-inline-end: calc(var(--mark-inset, 8px) + var(--mark-size, 26px) + 2px);
		top: 50%;
		transform: translateY(-50%);
		display: none;
		/* Leave room for the mark and at least 96px of the field's own value at 320px. */
		max-width: min(180px, calc(100% - var(--mark-inset, 8px) - 124px));
		height: 20px;
		overflow: hidden;
		border-radius: 5px;
		pointer-events: none;
	}
	.pick.show { display: block; }
	.pick-chip {
		display: flex;
		align-items: center;
		gap: 5px;
		height: 100%;
		max-width: 100%;
		padding: 0 8px;
		box-sizing: border-box;
		border: 1px solid color-mix(in oklab, var(--mark-ink, #4b5563) 16%, transparent);
		border-radius: 5px;
		background: color-mix(in oklab, var(--mark-ink, #4b5563) 10%, transparent);
		color: var(--mark-ink, #4b5563);
		font-size: 11px;
		font-weight: 600;
		line-height: 1;
		white-space: nowrap;
		box-shadow: 0 2px 8px -4px rgba(0, 0, 0, 0.25);
	}
	.pick-name { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	/* The live region is the announcement; the chip is visual only. Closed shadow root, so the
	   page cannot read the entry name it carries. */
	.live {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}
	.hint {
		position: absolute;
		inset-inline-end: 0;
		top: calc(100% + 6px);
		display: none;
		align-items: center;
		gap: 6px;
		max-width: 240px;
		padding: 5px 9px;
		border-radius: 7px;
		background: #fff;
		color: #17202b;
		border: 1px solid rgba(0, 0, 0, 0.14);
		box-shadow: 0 10px 26px -10px rgba(0, 0, 0, 0.35);
		font-size: 11px;
		font-weight: 500;
		line-height: 1.25;
	}
	.hint.show { display: flex; animation: tp-hint-in 0.16s var(--ease-out) both; }
	.above .hint { top: auto; bottom: calc(100% + 6px); }
	.hint .glyph { width: 12px; height: 12px; color: #17202b; flex: none; }
	/* The one-time hint is a sentence, not a keycap: German runs to 245px, over the 205px the
	   bubble has beside its icon, so let it wrap to two lines instead of overflowing. */
	.hint { white-space: normal; }
	.hint-text {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	@keyframes tp-mark-in { from { opacity: 0; transform: translateY(-50%) scale(0.86); } }
	@keyframes tp-hint-in { from { opacity: 0; transform: translateY(-3px); } }
	@media (prefers-reduced-motion: reduce) {
		.mark, .hint.show { animation: none; }
	}
	@media (forced-colors: active) {
		.mark, .pick-name, .hint { color: ButtonText; }
		.count { background: ButtonText; color: ButtonFace; box-shadow: 0 0 0 1.5px ButtonFace; }
		.pick-chip { background: ButtonFace; border-color: ButtonText; box-shadow: none; }
		.hint { background: Canvas; color: CanvasText; border-color: ButtonText; }
	}
	/* At 200% zoom on a 320px screen the field is ~152px wide. The chip cannot keep 124px of the
	   value and still be readable, so it overlays the value for its 2s confirmation instead. */
	@container (max-width: 240px) {
		.pick { max-width: calc(100% - var(--mark-inset, 8px) - 40px); }
	}
`;

function ensureHost(): ShadowRoot | null {
	if (host?.isConnected && root) return root;
	destroyHost();
	const el = document.createElement("div");
	// Random id with its own prefix: the picker hosts use `tp-`, and the e2e helpers locate them by
	// that prefix. A mark host sharing it would shadow the picker in those selectors.
	el.id = `bmk-${Math.random().toString(36).slice(2, 10)}`;
	el.style.cssText =
		"position: absolute; top: 0; left: 0; margin: 0; padding: 0; border: 0; pointer-events: none;";
	const shadow = el.attachShadow({ mode: "closed" });
	shadow.innerHTML = `<style>${STYLE}</style>
		<div class="wrap">
			<button class="mark" type="button" tabindex="-1"><span class="berry">${BERRY_SVG}<span class="count" aria-hidden="true"></span></span></button>
			<span class="pick" aria-hidden="true"><span class="pick-chip"><span class="pick-name"></span></span></span>
			<span class="live" role="status" aria-live="polite" aria-atomic="true"></span>
			<div class="hint" aria-hidden="true">${BERRY_SVG}<span class="hint-text"></span></div>
		</div>`;
	document.body.appendChild(el);
	host = el;
	root = shadow;
	markEl = shadow.querySelector<HTMLButtonElement>(".mark");
	markEl?.setAttribute("aria-label", t("autofillShowMenu"));
	countEl = shadow.querySelector<HTMLElement>(".count");
	pickEl = shadow.querySelector<HTMLElement>(".pick");
	pickChipEl = shadow.querySelector<HTMLElement>(".pick-chip");
	pickNameEl = shadow.querySelector<HTMLElement>(".pick-name");
	liveEl = shadow.querySelector<HTMLElement>(".live");
	hintEl = shadow.querySelector<HTMLElement>(".hint");
	hintTextEl = shadow.querySelector<HTMLElement>(".hint-text");

	// preventDefault on pointerdown keeps focus where it is; focusing the field explicitly is what
	// makes the picker's arrow-key navigation work after a mark click on a hovered (unfocused)
	// field. The page sees a normal focus, which is what the user just asked for.
	markEl?.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		e.stopPropagation();
		field?.focus({ preventScroll: true });
	});
	markEl?.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
		if (!field) return;
		clearHint();
		openCb?.(field);
	});
	return root;
}

function destroyHost(): void {
	clearPick();
	restoreFieldAria();
	if (host) host.remove();
	host = null;
	root = null;
	markEl = null;
	countEl = null;
	pickEl = null;
	pickChipEl = null;
	pickNameEl = null;
	liveEl = null;
	hintEl = null;
	hintTextEl = null;
}

/** Write the host's position from the field's box. Returns false when the field is gone. */
let lastLiveCheck = Number.NaN;
let liveField = true;
const LIVE_CHECK_MS = 150;
// The mark is a small icon pinned to a field: 30fps is plenty for following a scroll and halves
// the per-frame rect read. The picker keeps 60fps while its menu is open.
const TRACK_FRAME_MS = 30;
function position(rectOverride?: DOMRect, liveKnown = false): boolean {
	if (!field || !host) return false;
	const rect = rectOverride ?? field.getBoundingClientRect();
	// `anchorIsLive` reads computed visibility and client rects; the field's *position* must be
	// followed every frame, but its liveness does not. Check it at ~7Hz, like the picker's hit test.
	// When the picker's tracker supplies the rect it has already done the live check.
	if (!liveKnown) {
		const now = performance.now();
		if (Number.isNaN(lastLiveCheck) || now - lastLiveCheck >= LIVE_CHECK_MS) {
			lastLiveCheck = now;
			liveField = anchorIsLive(field, rect);
		}
	}
	// The field's text box can be much shorter than its visual wrapper: Yahoo's is 17.5px inside a
	// 42px control. The mark only needs enough room for its centre line, so use the same floor as
	// `isRendered`, not the control's height. A narrow field (a site's small user/password boxes
	// are often under 88px) still gets the mark: the button overlaps the text, and the user
	// types to the left of it.
	if (!liveField || field.disabled || field.readOnly || rect.width < 34 || rect.height < 12) {
		hide();
		return false;
	}
	const offset = hostOffset(host);
	const transform = `translate3d(${rect.left + offset.x}px, ${rect.top + offset.y}px, 0)`;
	const width = `${rect.width}px`;
	const height = `${rect.height}px`;
	if (host.style.transform !== transform) host.style.transform = transform;
	if (host.style.width !== width) host.style.width = width;
	if (host.style.height !== height) host.style.height = height;
	const { glyph, button } = markMetrics(rect.height);
	setVar("--mark-inset", `${insetFor(field, rect)}px`);
	setVar("--mark-size", `${button}px`);
	setVar("--glyph-size", `${glyph}px`);
	host.classList.toggle("above", rect.bottom + 64 > window.innerHeight);
	return true;
}

function setVar(name: string, value: string): void {
	if (host && host.style.getPropertyValue(name) !== value) host.style.setProperty(name, value);
}

/** The picker's tracker owns the field rect while a menu is open; feed it to the mark so there is
 *  one loop and one `getBoundingClientRect`, not two. */
function reposition(rect: DOMRect): void {
	if (visible && trackingSuspended) position(rect, true);
}

function tick(ts: number): void {
	raf = null;
	if (!visible || !field || !host) return;
	if (ts - lastTrackFrame < TRACK_FRAME_MS) {
		raf = requestAnimationFrame(tick);
		return;
	}
	lastTrackFrame = ts;
	if (!position()) return;
	raf = requestAnimationFrame(tick);
}

function startTracking(): void {
	if (trackingSuspended || raf !== null) return;
	raf = requestAnimationFrame(tick);
}

function stopTracking(): void {
	if (raf !== null) {
		cancelAnimationFrame(raf);
		raf = null;
	}
}

/** While a picker is open its tracker follows the field; the mark's own loop would be a second
 *  rect read per frame. The picker feeds `reposition` instead. */
function suspendTracking(): void {
	trackingSuspended = true;
	stopTracking();
}

function resumeTracking(): void {
	trackingSuspended = false;
	if (visible) startTracking();
}

const PICK_ENTER_MS = 100;
// Deliberately slow: the entry name is a confirmation the user reads, not a transient toast.
const PICK_EXIT_MS = 2000;
const PICK_HOLD_MS = 2000;
// Reduced motion keeps the 2s read but replaces the 2s fade with a short one.
const REDUCED_EXIT_MS = 200;

function clearPick(): void {
	if (pickTimer !== null) {
		clearTimeout(pickTimer);
		pickTimer = null;
	}
	if (pickAnim) {
		pickAnim.cancel();
		pickAnim = null;
	}
	pickEl?.classList.remove("show");
	if (pickChipEl) pickChipEl.style.transform = "";
	pickNameEl?.removeAttribute("data-tp-text");
}

function clearHint(): void {
	if (hintTimer !== null) {
		clearTimeout(hintTimer);
		hintTimer = null;
	}
	hintEl?.classList.remove("show");
}

function hide(): void {
	stopTracking();
	visible = false;
	if (host) host.style.display = "none";
	if (field) restoreFieldAria(field);
	field = null;
	clearPick();
	clearHint();
	setCount(0);
}

/** The badge on the icon: how many entries this field would show. `0` draws nothing. */
function setCount(count: number | undefined): void {
	if (!countEl) return;
	const n = Math.floor(count ?? 0);
	if (n > 0) countEl.dataset.tpText = n > COUNT_MAX ? `${COUNT_MAX}+` : String(n);
	else countEl.removeAttribute("data-tp-text");
	// The count is `aria-hidden` inside the button, so put it in the accessible name too: a
	// screen-reader user should know how many entries the mark offers before opening it.
	markEl?.setAttribute(
		"aria-label",
		n > 0
			? `${t("autofillShowMenu")} (${n > COUNT_MAX ? `${COUNT_MAX}+` : n})`
			: t("autofillShowMenu"),
	);
}

/**
 * Announce a short confirmation through the visually hidden live region. Clearing first makes a
 * repeated identical message (the same entry picked twice) announce again instead of being
 * swallowed as an unchanged node.
 */
function announce(text: string): void {
	if (!liveEl || !text) return;
	liveEl.removeAttribute("data-tp-text");
	queueMicrotask(() => {
		if (liveEl) liveEl.dataset.tpText = text;
	});
}

// The field is a real combobox while the mark is up. The menu lives in an iframe (or a closed
// shadow root), so `aria-controls`/`aria-activedescendant` cannot reference its rows across the
// boundary; the open/closed state rides `aria-expanded` and the active row is announced through
// the live region instead. Save the page's own values and put them back on hide.
type SavedAria = { haspopup: string | null; expanded: string | null };
const savedAria = new WeakMap<HTMLInputElement, SavedAria>();
let ariaField: HTMLInputElement | null = null;

function decorateFieldAria(next: HTMLInputElement): void {
	if (ariaField === next) return;
	if (ariaField) restoreFieldAria(ariaField);
	ariaField = next;
	savedAria.set(next, {
		haspopup: next.getAttribute("aria-haspopup"),
		expanded: next.getAttribute("aria-expanded"),
	});
	next.setAttribute("aria-haspopup", "listbox");
	if (savedAria.get(next)?.expanded === null) next.setAttribute("aria-expanded", "false");
}

function restoreFieldAria(target: HTMLInputElement | null = ariaField): void {
	if (!target) return;
	const saved = savedAria.get(target);
	if (!saved) return;
	if (saved.haspopup === null) target.removeAttribute("aria-haspopup");
	else target.setAttribute("aria-haspopup", saved.haspopup);
	if (saved.expanded === null) target.removeAttribute("aria-expanded");
	else target.setAttribute("aria-expanded", saved.expanded);
	savedAria.delete(target);
	if (ariaField === target) ariaField = null;
}

function setExpanded(open: boolean): void {
	ariaField?.setAttribute("aria-expanded", open ? "true" : "false");
}

/** True when a page click at viewport (x, y) lands inside the mark's button on `target`.
 *  The host is the click target when it is there; this covers the moment it is not (a menu is
 *  collapsing, or the pointer just arrived on the field), where the click reaches the input. */
function markZoneAt(rect: DOMRect, rtl: boolean, x: number, y: number, inset: number): boolean {
	const { button } = markMetrics(rect.height);
	const edge = rtl ? rect.left + inset : rect.right - inset;
	const centerY = rect.top + rect.height / 2;
	const inX = rtl ? x >= edge && x <= edge + button : x >= edge - button && x <= edge;
	return inX && y >= centerY - button / 2 && y <= centerY + button / 2;
}

function isMarkZone(target: HTMLInputElement, x: number, y: number): boolean {
	const rect = target.getBoundingClientRect();
	const rtl = getComputedStyle(target).direction === "rtl";
	return markZoneAt(rect, rtl, x, y, insetFor(target, rect));
}

/** The mark's zone on a field the menu covers. A click on a row there switches the menu to the
 *  field; the row's own open button keeps its click (content.ts `onOpenEntry`). */
function isMarkSwitchZone(target: HTMLInputElement, x: number, y: number): boolean {
	const rect = target.getBoundingClientRect();
	const rtl = getComputedStyle(target).direction === "rtl";
	// The menu covers the field here; reuse the inset the mark was last drawn at rather than
	// hit-testing through the menu.
	return markZoneAt(rect, rtl, x, y, insetFor(target, rect, false));
}

/** True for a light `rgb()`/`rgba()` colour: a field drawn in light text sits on a dark fill. */
function isLightInk(color: string): boolean {
	const m = color.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
	if (!m) return false;
	const [r, g, b] = [m[1], m[2], m[3]].map((v) => Number(v) / 255);
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.5;
}

/** Attach the host to `next` and start tracking it. Shared by the mark, the pick chip and the
 *  hint: all live in the same shadow root, so they need the same attach/position/track block. */
function attach(next: HTMLInputElement): boolean {
	const shadow = ensureHost();
	if (!shadow || !host) return false;
	const changed = field !== next;
	field = next;
	visible = true;
	host.style.display = "block";
	if (changed) {
		lastLiveCheck = Number.NaN;
		liveField = true;
		clearPick();
		clearHint();
	}
	try {
		const cs = getComputedStyle(next);
		const ink = cs.color && cs.color !== "transparent" ? cs.color : "#000";
		host.style.setProperty("--mark-ink", ink);
		host.style.setProperty("--mark-on-ink", isLightInk(ink) ? "#000" : "#fff");
		// The mark sits at the inline end; the chip slides in from that end. In RTL the chip is
		// on the other side of the berry, so the hidden offset is negative.
		host.style.setProperty("--pick-shift", cs.direction === "rtl" ? "-100%" : "100%");
	} catch {
		host.style.setProperty("--mark-ink", "#000");
		host.style.setProperty("--mark-on-ink", "#fff");
		host.style.setProperty("--pick-shift", "100%");
	}
	host.classList.toggle("no-mark", !markAllowed);
	if (!position()) return false;
	startTracking();
	return true;
}

/** Show the mark on `field`. `hint` is a one-time explanation, already localized; `count` is the
 *  number of entries the field would show, drawn on the badge. */
function show(next: HTMLInputElement, opts?: { hint?: string; count?: number }): void {
	if (!markAllowed) {
		// Shortcut-only mode has no mark to extend from; a flash still draws the chip.
		hide();
		return;
	}
	if (!attach(next)) return;
	decorateFieldAria(next);
	setCount(opts?.count);
	// Show the hint whenever it is due, not only when the field changed: on a cold page the mark
	// can paint from the cached result before the query that carries `hint` has landed, and the
	// second `show` for the same field is the one that has it.
	if (opts?.hint && !hintEl?.classList.contains("show")) showHint(opts.hint);
}

function showHint(text: string): void {
	if (!hintEl || !hintTextEl) return;
	hintTextEl.textContent = text;
	hintEl.classList.add("show");
	if (hintTimer !== null) clearTimeout(hintTimer);
	hintTimer = setTimeout(() => {
		hintTimer = null;
		hintEl?.classList.remove("show");
	}, 5000);
	hintShownCb?.();
}

/**
 * The entry name as an extension of the mark: it extends out of the berry, holds, then scrolls
 * back into it and hides. Transform only, so the field's own text and the menu are untouched.
 */
function flash(next: HTMLInputElement, name: string): void {
	if (!attach(next)) return;
	if (!pickEl || !pickChipEl || !pickNameEl) return;
	clearHint();
	clearPick();
	pickNameEl.dataset.tpText = name;
	pickEl.classList.add("show");
	// The live region is the screen-reader confirmation; the chip is the visual one.
	announce(name);
	const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
	const shift =
		window.getComputedStyle(pickChipEl).getPropertyValue("--pick-shift").trim() || "100%";
	const enter = reduced ? 0 : PICK_ENTER_MS;
	const hold = PICK_HOLD_MS;
	const exit = reduced ? REDUCED_EXIT_MS : PICK_EXIT_MS;
	const total = enter + hold + exit;
	if (typeof pickChipEl.animate === "function") {
		if (reduced) {
			// No slide: keep the 2s read, then a short fade.
			pickAnim = pickChipEl.animate(
				[{ opacity: 1 }, { opacity: 1, offset: (enter + hold) / total }, { opacity: 0 }],
				{ duration: total, easing: "ease-out", fill: "forwards" },
			);
		} else {
			pickAnim = pickChipEl.animate(
				[
					{ transform: `translateX(${shift})` },
					{ transform: "translateX(0)", offset: enter / total },
					{ transform: "translateX(0)", offset: (enter + hold) / total },
					{ transform: `translateX(${shift})` },
				],
				{ duration: total, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" },
			);
		}
		pickAnim.onfinish = () => {
			pickAnim = null;
			pickEl?.classList.remove("show");
			if (pickChipEl) pickChipEl.style.transform = "";
			if (!markAllowed && visible) hide();
		};
	}
	// The timer is the fallback (and the only path in jsdom): hide even if WAAPI is throttled.
	if (pickTimer !== null) clearTimeout(pickTimer);
	pickTimer = setTimeout(() => {
		pickTimer = null;
		pickEl?.classList.remove("show");
		if (pickChipEl) pickChipEl.style.transform = "";
		if (!markAllowed && visible) hide();
	}, total + 60);
}

/** Shortcut-only mode: no mark, but the pick chip still reports a fill. */
function setMarkAllowed(allowed: boolean): void {
	markAllowed = allowed;
	host?.classList.toggle("no-mark", !allowed);
	if (!allowed && visible) hide();
}

onTeardown(() => {
	stopTracking();
	destroyHost();
});

/** The in-field affordance facade. */
export const affordance = {
	show,
	hide,
	dismissPick: clearPick,
	flash,
	setMarkAllowed,
	dismissHint: clearHint,
	/** Reflect the menu's open state on the field for screen readers. */
	setExpanded,
	isMarkZone,
	isMarkSwitchZone,
	/** Announce a picker row or a fill through the persistent live region. */
	announce,
	/** The picker's tracker owns the field rect while a menu is open; the mark follows it. */
	suspendTracking,
	resumeTracking,
	reposition,
	visibleFor: (): HTMLInputElement | null => (visible ? field : null),
	/** True when `node` is the affordance host (a pointer event's retargeted target). */
	ownsNode: (node: Node): boolean => !!host && (node === host || host.contains(node)),
	/** The mark's viewport rect, for a menu that collapses back into it. Null when the mark is
	 *  not drawn (shortcut-only mode, hidden field), so the caller can close instantly. */
	markRect: (): DOMRect | null => {
		if (!visible || !markAllowed || !markEl?.isConnected) return null;
		return markEl.getBoundingClientRect();
	},
	onOpen(cb: (field: HTMLInputElement) => void): void {
		openCb = cb;
	},
	onHintShown(cb: () => void): void {
		hintShownCb = cb;
	},
};

/**
 * Test seam: the closed shadow root, which `host.shadowRoot` hides from the page by design.
 * Only code that can import this module reaches it; the page still cannot.
 */
export function __shadowRootForTest(): ShadowRoot | null {
	return root;
}
