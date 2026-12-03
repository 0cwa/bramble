#!/usr/bin/env node
// Capture a live page (or one of its frames) as a static DOM fixture for the extension's
// detection tests (clients/extension/src/fixtures/sites/). Unlike capture-har.mjs, nothing of the
// site's code is kept: scripts, styles, media and event handlers are removed, and what CSS hid is
// inlined as display:none so jsdom sees what the page showed.
//
//   node scripts/capture-fixture.mjs <name> <url> [--manual] [--frame <url part>] [--locale de-DE]
//                                    [--wait 4000] [--steps '<json>'] [--out <dir>]
//
// --manual opens a visible browser and waits for Enter in this terminal: walk to the form by hand
// (a cart, a sign-in with a throwaway account, a consent wall), then press Enter to capture.
// --steps runs simple steps first: [{"goto":url} | {"click":sel} | {"fill":[sel,value]} |
// {"waitFor":sel} | {"replaceUrl":[from,to]} | {"wait":ms}]. Use reserved example values
// (nobody@example.com), never real ones.
//
// What a page derives from where it is opened is dropped: preselected options, prefilled boxes,
// hidden inputs' values, and long tokens in the page's path. Read the file before committing it.
// Writes to a new temporary directory unless --out is given, and prints the fields it found.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { chromium } from "@playwright/test";

const VALUE_FLAGS = new Set(["--frame", "--locale", "--wait", "--steps", "--out"]);
const argv = process.argv.slice(2);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(argv[i - 1]));
const [name, url] = positional;
const arg = (flag) => {
	const i = argv.indexOf(flag);
	return i === -1 ? undefined : argv[i + 1];
};
if (!name || !url) {
	console.error("usage: node scripts/capture-fixture.mjs <name> <url> [--manual] [--frame part] [--steps json]");
	process.exit(2);
}
const manual = argv.includes("--manual");
const steps = JSON.parse(arg("--steps") ?? "[]");
const framePart = arg("--frame");
const outDir = arg("--out") ?? mkdtempSync(path.join(tmpdir(), "bramble-fixture-"));

const browser = await chromium.launch({ headless: !manual && !argv.includes("--headed") });
const context = await browser.newContext({
	locale: arg("--locale") ?? "en-US",
	viewport: { width: 1280, height: 1600 },
});
const page = await context.newPage();
try {
	await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
	await page.waitForTimeout(Number(arg("--wait") ?? 4000));
	for (const step of steps) {
		if (step.goto) await page.goto(step.goto, { waitUntil: "domcontentloaded", timeout: 45000 });
		if (step.replaceUrl) {
			const next = page.url().replace(step.replaceUrl[0], step.replaceUrl[1]);
			await page.goto(next, { waitUntil: "domcontentloaded", timeout: 45000 });
		}
		if (step.fill) await page.fill(step.fill[0], step.fill[1], { timeout: 15000 });
		if (step.click) await page.click(step.click, { timeout: 15000 });
		if (step.waitFor) await page.waitForSelector(step.waitFor, { timeout: 30000 });
		await page.waitForTimeout(step.wait ?? 2500);
	}
	if (manual) {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		await rl.question("Walk to the form, then press Enter here to capture it. ");
		rl.close();
	}
	const target = framePart ? page.frames().find((f) => f.url().includes(framePart)) : page.mainFrame();
	if (!target) throw new Error(`no frame matching ${framePart}: ${page.frames().map((f) => f.url()).join(" ")}`);
	const found = await target.evaluate(() => {
		const hidden = [];
		for (const el of document.body.querySelectorAll("*")) {
			const cs = getComputedStyle(el);
			if (cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0") continue;
			const parent = el.parentElement;
			if (parent && getComputedStyle(parent).display === "none") continue;
			hidden.push(el);
		}
		for (const el of hidden) el.setAttribute("style", `${el.getAttribute("style") ?? ""};display:none`);
		const drop = "script, noscript, style, link, meta, svg, img, picture, video, audio, source, template, canvas";
		for (const el of document.querySelectorAll(drop)) el.remove();
		for (const f of document.querySelectorAll("iframe")) {
			f.removeAttribute("src");
			f.removeAttribute("srcdoc");
		}
		for (const o of document.querySelectorAll("option[selected]")) o.removeAttribute("selected");
		for (const input of document.querySelectorAll("input")) {
			if (!/^(radio|checkbox|submit|button|reset|image)$/.test(input.type)) input.removeAttribute("value");
		}
		for (const box of document.querySelectorAll("textarea")) box.textContent = "";
		for (const el of document.querySelectorAll("*")) {
			for (const a of [...el.attributes]) {
				if (a.name.startsWith("on") || a.name === "nonce" || a.name === "integrity") el.removeAttribute(a.name);
			}
		}
		const fields = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")];
		return {
			lang: document.documentElement.lang,
			fields: fields
				.filter((f) => !f.closest('[style*="display:none"]'))
				.map((f) => `${f.tagName.toLowerCase()} ${f.getAttribute("name") ?? f.id} ${f.getAttribute("autocomplete") ?? ""}`),
		};
	});
	const body = await target.evaluate(() => document.body.outerHTML);
	const where = new URL(target.url());
	const route = where.pathname.replace(/[A-Za-z0-9_-]{20,}/g, "<token>");
	mkdirSync(outDir, { recursive: true });
	const file = path.join(outDir, `${name}.html`);
	writeFileSync(
		file,
		`<!doctype html>\n<!-- ${name}: captured ${new Date().toISOString().slice(0, 10)} from ${where.origin}${route}. Scripts, styles, media, preselected options and prefilled values removed; what CSS hid is inlined as display:none. -->\n<html lang="${found.lang}">\n${body}\n</html>\n`,
	);
	console.log(`${file}\n${found.fields.join("\n")}`);
} catch (e) {
	console.error(`capture failed at ${page.url()}: ${e.message.split("\n")[0]}`);
	process.exitCode = 1;
} finally {
	await browser.close();
}
