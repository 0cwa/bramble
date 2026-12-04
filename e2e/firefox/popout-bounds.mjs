#!/usr/bin/env node
// #225: Firefox keeps one saved size and position for all of its windows, and moving or resizing
// the pop-out overwrote it, so the next window Firefox opened came up pop-out sized. Each check
// moves the pop-out the way a user would, then reads what Firefox saved or opens the next window.
// Run it HEADED=1: a headless window does not save its bounds the same way.
//
// Manual, not CI: it wants a stock Firefox (see driver.mjs). Build first:
//
//   pnpm --filter @vault/platform-extension build:firefox
//   HEADED=1 FIREFOX_BINARY=/path/to/firefox node e2e/firefox/popout-bounds.mjs

import { readFileSync } from "node:fs";
import path from "node:path";
import { launch, OPENER_PAGE, serve, sleep, waitFor } from "./driver.mjs";

const ALL = `browser.windows.getAll().then((ws) => ws.map((w) => ({ id: w.id, type: w.type, state: w.state, left: w.left, top: w.top, width: w.width, height: w.height })))`;
const BOUNDS = `({ left: screenX, top: screenY, width: outerWidth, height: outerHeight })`;
const MAIN = { left: 40, top: 60, width: 1000, height: 760 };
/** The pop-out's 1.5 s settle, and Firefox's own half-second save delay after it. */
const SETTLE_MS = 4_000;
/** Quicker than a person gets from the pop-out to the main window's close button. */
const QUICK_MS = 400;

let failed = 0;
function check(name, ok, detail) {
	if (!ok) failed++;
	console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`);
}

const sameBounds = (a, b) =>
	!!a && ["left", "top", "width", "height"].every((key) => a[key] === b[key]);

/** Run `scenario` in a fresh Firefox with the main window at MAIN and a pop-out beside it. Resolves
 * with the bounds Firefox saved for its next window, read once it has quit. `spare` adds a
 * minimized window, so one is left to open the next from once the main window and pop-out close. */
async function withPopout(scenario, { maximized = false, spare = false } = {}) {
	const server = await serve({ "*": { body: OPENER_PAGE } });
	const firefox = await launch();
	let saved;
	try {
		const [tab] = (await firefox.contexts()).map((c) => c.context);
		const options = await firefox.openExtensionPage(tab, `http://localhost:${server.port}/`, "options.html");
		const [main] = await firefox.evaluate(options, ALL);
		if (spare) {
			await firefox.newWindow();
			const other = (await firefox.evaluate(options, ALL)).find((w) => w.id !== main.id);
			await firefox.evaluate(options, `browser.windows.update(${other.id}, { state: "minimized" })`);
		}
		await firefox.evaluate(options, `browser.windows.update(${main.id}, ${JSON.stringify(MAIN)})`);
		if (maximized) {
			await sleep(500);
			await firefox.evaluate(options, `browser.windows.update(${main.id}, { state: "maximized" })`);
		}
		await sleep(1_500);
		await firefox.evaluate(options, `browser.runtime.sendMessage({ type: "POPOUT_OPEN", payload: {} })`);
		const popout = await waitFor(
			async () => (await firefox.evaluate(options, ALL)).find((w) => w.type === "popup"),
			"the pop-out",
		);
		const popoutPage = await waitFor(
			async () => (await firefox.contexts()).find((c) => c.url.includes("popup.html?detached=1"))?.context,
			"the pop-out's page",
		);
		await sleep(2_500);
		for (let i = 1; i <= 3; i++) {
			const bounds = { width: 520 + i * 10, height: 640 + i * 10, left: 700 + i * 5, top: 120 };
			await firefox.evaluate(options, `browser.windows.update(${popout.id}, ${JSON.stringify(bounds)})`);
			await sleep(250);
		}
		await scenario({ firefox, options, popoutPage, popout, main });
	} catch (error) {
		failed++;
		console.error(error);
	} finally {
		await firefox.quit({
			beforeRemove: (profile) => {
				const store = JSON.parse(readFileSync(path.join(profile, "xulstore.json"), "utf8"));
				const s = store["chrome://browser/content/browser.xhtml"]?.["main-window"];
				saved = s && {
					left: Number(s.screenX),
					top: Number(s.screenY),
					width: Number(s.width),
					height: Number(s.height),
				};
			},
		});
		await server.close();
	}
	return saved;
}

/** Open the next window and read its bounds once Bramble has had time to put them right. */
async function nextWindow(firefox) {
	const opened = await firefox.newWindow();
	await sleep(1_500);
	return firefox.evaluate(opened, BOUNDS);
}

const saved = await withPopout(async ({ firefox, options }) => {
	await sleep(SETTLE_MS);
	await firefox.close(options).catch(() => {});
});
check("Firefox saves the browser window's bounds, not the pop-out's", sameBounds(saved, MAIN), saved);

await withPopout(async ({ firefox, popoutPage, main }) => {
	await sleep(QUICK_MS);
	await firefox.evaluate(popoutPage, `browser.windows.remove(${main.id}).then(() => true)`);
	await sleep(1_000);
	const opened = await nextWindow(firefox);
	check("the main window closed right after a resize: the next window gets its bounds", sameBounds(opened, MAIN), opened);
});

await withPopout(
	async ({ firefox, options, popout, main }) => {
		await sleep(QUICK_MS);
		// The pop-out closes along with the main window, before it can report settling.
		await firefox
			.evaluate(options, `(browser.windows.remove(${popout.id}), browser.windows.remove(${main.id}), true)`)
			.catch(() => {});
		// Firefox suspends a background page idle for 30 s, so the next window has to wake it.
		await sleep(35_000);
		const opened = await nextWindow(firefox);
		check("the pop-out closed with the main window: a window opened later gets its bounds", sameBounds(opened, MAIN), opened);
	},
	{ spare: true },
);

await withPopout(
	async ({ firefox, popoutPage }) => {
		await sleep(SETTLE_MS);
		const before = new Set((await firefox.evaluate(popoutPage, ALL)).map((w) => w.id));
		await nextWindow(firefox);
		const opened = (await firefox.evaluate(popoutPage, ALL)).find((w) => !before.has(w.id));
		check("beside a maximized window, the next window opens maximized", opened?.state === "maximized", opened);
	},
	{ maximized: true },
);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
