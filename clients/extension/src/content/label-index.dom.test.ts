/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadFixture } from "../fixtures/load";
import { createScan, deepQueryAll, labelText, resetDomScanForTest } from "./detection";

afterEach(() => {
	document.body.innerHTML = "";
	resetDomScanForTest();
});

const SITES = Object.keys(import.meta.glob("../fixtures/sites/*.html")).map((p) =>
	p
		.split("/")
		.pop()!
		.replace(/\.html$/, ""),
);

describe("one label index per parse", () => {
	it("answers exactly as labelText does on every captured page", () => {
		expect(SITES.length).toBeGreaterThan(10);
		for (const site of SITES) {
			loadFixture(site);
			resetDomScanForTest();
			const scan = createScan(document);
			for (const el of deepQueryAll<HTMLInputElement>("input")) {
				expect(scan.label(el), `${site} ${el.outerHTML.slice(0, 80)}`).toBe(labelText(el));
			}
		}
	});

	it("finds a label inside a shadow root", () => {
		const host = document.createElement("div");
		document.body.append(host);
		const root = host.attachShadow({ mode: "open" });
		root.innerHTML = '<label for="z">ZIP code</label><input id="z">';
		resetDomScanForTest();
		const scan = createScan(document);
		expect(scan.label(root.querySelector("input")!)).toContain("ZIP code");
	});

	it("queries a page's labels once, not once per field", () => {
		const fields = Array.from(
			{ length: 200 },
			(_, i) => `<label for="f${i}">Field ${i}</label><input id="f${i}">`,
		);
		document.body.innerHTML = `<form>${fields.join("")}</form>`;
		resetDomScanForTest();
		const scan = createScan(document);
		const real = Document.prototype.querySelectorAll;
		let labelQueries = 0;
		Document.prototype.querySelectorAll = function (this: Document, selector: string) {
			if (selector.startsWith("label")) labelQueries += 1;
			return real.call(this, selector);
		} as typeof real;
		try {
			for (const el of document.querySelectorAll("input")) scan.label(el);
		} finally {
			Document.prototype.querySelectorAll = real;
		}
		expect(labelQueries).toBe(1);
	});

	it("collects textareas only when asked", () => {
		document.body.innerHTML = '<textarea name="street"></textarea><textarea disabled></textarea>';
		resetDomScanForTest();
		expect(createScan(document).textareas()).toHaveLength(1);
	});
});
