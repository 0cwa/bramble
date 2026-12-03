/**
 * @vitest-environment jsdom
 */
// Identity detection scored against Chromium's autofill corpus: 184 real forms with the type and
// section Chromium expects for every field (heuristics/README.md). The scores are checked in and
// may only rise; the run prints the current ones as JSON, to raise heuristics-baseline.json with. A row Bramble deliberately
// reads differently goes in heuristics-disagreements.json with its reason. See docs/identities.md,
// "Measuring detection".

import type { IdentitySlot } from "@core/identity/slots";
import { beforeAll, describe, expect, it } from "vitest";
import { parsePageFields, resetDomScanForTest } from "../content/detection";
import { identitySections } from "../content/identity-detect";
import baseline from "./heuristics-baseline.json";
import disagreements from "./heuristics-disagreements.json";
import { CHROMIUM_TO_SLOT, HARD_ZERO, scoreClass } from "./heuristics-map";

const inputs = import.meta.glob<string>("./heuristics/input/*.html", {
	eager: true,
	query: "?raw",
	import: "default",
});
const outputs = import.meta.glob<string>("./heuristics/output/*.out", {
	eager: true,
	query: "?raw",
	import: "default",
});

interface Row {
	type: string;
	name: string;
	label: string;
	section: string;
}

function parseOut(text: string): Row[] {
	return text
		.split("\n")
		.filter((line) => line.includes("|"))
		.map((line) => {
			const [type = "", name = "", label = "", , section = ""] = line
				.split("|")
				.map((p) => p.trim());
			return { type, name, label, section };
		});
}

const FIELD =
	"input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]):not([type=file]), select, textarea";

interface Tally {
	tp: number;
	fp: number;
	fn: number;
}

interface Scores {
	precision: Record<string, number>;
	recall: Record<string, number>;
	sections: number;
	hardZero: string[];
	unaligned: number;
	tallies: Record<string, Tally>;
}

// HEURISTICS_DETAIL=1 prints every row where Bramble and the corpus disagree.
const DETAIL =
	(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
		.HEURISTICS_DETAIL === "1";
const mismatches: string[] = [];

const excluded = new Set(
	(disagreements as { file: string; name: string }[]).map((d) => `${d.file}|${d.name}`),
);

function score(): Scores {
	const tallies: Record<string, Tally> = {};
	const tally = (cls: string) => {
		tallies[cls] ??= { tp: 0, fp: 0, fn: 0 };
		return tallies[cls];
	};
	const hardZero: string[] = [];
	let unaligned = 0;
	let pairs = 0;
	let agree = 0;
	for (const [path, html] of Object.entries(inputs).sort()) {
		const file = path
			.split("/")
			.pop()!
			.replace(/\.html$/, "");
		const out = outputs[`./heuristics/output/${file}.out`];
		if (out === undefined) continue;
		document.body.innerHTML = html;
		// A few pages were saved with Chromium's own debug titles ("overall type: ..."), which no
		// real page has.
		for (const el of document.querySelectorAll('[title^="overall type:"]'))
			el.removeAttribute("title");
		resetDomScanForTest();
		const model = parsePageFields(document, identitySections);
		const ours = new Map<Element, { slot: IdentitySlot; section: number }>();
		model.identity.forEach((section, i) => {
			for (const f of section.fields) ours.set(f.el, { slot: f.slot, section: i });
		});

		const fields = [...document.querySelectorAll(FIELD)];
		const used = new Set<Element>();
		const scored: { row: Row; mine: number | undefined }[] = [];
		for (const row of parseOut(out)) {
			const el = row.name
				? fields.find(
						(e) => !used.has(e) && (e.getAttribute("name") === row.name || e.id === row.name),
					)
				: undefined;
			if (!el) {
				unaligned++;
				continue;
			}
			used.add(el);
			if (excluded.has(`${file}|${row.name}`)) continue;
			const mine = ours.get(el);
			if (mine && HARD_ZERO.test(row.type)) hardZero.push(`${file}: ${row.name} (${row.type})`);
			const expected = CHROMIUM_TO_SLOT[row.type];
			const want = expected ? scoreClass(expected) : null;
			const got = mine ? scoreClass(mine.slot) : null;
			// Chromium has no birthday type and types a title in few forms: either found where it
			// expects nothing isn't scored.
			if (!want && (got?.startsWith("birthday") || got === "name.title")) continue;
			if (DETAIL && want !== got)
				mismatches.push(`${file} ${row.name} ${row.type} -> ${got} [${row.label}]`);
			if (want && got === want) tally(want).tp++;
			else {
				if (got) tally(got).fp++;
				if (want) tally(want).fn++;
			}
			if (want && got) scored.push({ row, mine: mine?.section });
		}
		for (let i = 0; i < scored.length; i++) {
			for (let j = i + 1; j < scored.length; j++) {
				const a = scored[i]!;
				const b = scored[j]!;
				pairs++;
				if ((a.row.section === b.row.section) === (a.mine === b.mine)) agree++;
			}
		}
	}
	const round = (n: number) => Math.round(n * 10000) / 10000;
	const precision: Record<string, number> = {};
	const recall: Record<string, number> = {};
	for (const [cls, t] of Object.entries(tallies)) {
		precision[cls] = round(t.tp + t.fp > 0 ? t.tp / (t.tp + t.fp) : 0);
		recall[cls] = round(t.tp + t.fn > 0 ? t.tp / (t.tp + t.fn) : 0);
	}
	return {
		precision,
		recall,
		sections: round(pairs > 0 ? agree / pairs : 0),
		hardZero,
		unaligned,
		tallies,
	};
}

let scores: Scores;

beforeAll(() => {
	// The corpus types every field, shown or not, and its saved pages hide whole forms with styles
	// they no longer carry the state for (tabs, modals, mobile twins). Every field counts as
	// rendered here; identity-sections.dom.test.ts covers the rendered-only rule.
	Object.defineProperty(Element.prototype, "checkVisibility", {
		value: () => true,
		configurable: true,
	});
	scores = score();
	const lines = Object.keys(scores.tallies)
		.sort()
		.map((cls) => {
			const t = scores.tallies[cls]!;
			return `${cls.padEnd(20)} p ${scores.precision[cls]?.toFixed(3)}  r ${scores.recall[cls]?.toFixed(3)}  (tp ${t.tp} fp ${t.fp} fn ${t.fn})`;
		});
	console.log(
		`identity detection vs Chromium's corpus\n${lines.join("\n")}\nsections ${scores.sections}  unaligned rows ${scores.unaligned}`,
	);
	if (DETAIL) console.log(mismatches.join("\n"));
	const { precision, recall, sections } = scores;
	console.log(`baseline: ${JSON.stringify({ precision, recall, sections })}`);
});

describe("identity detection against Chromium's corpus", () => {
	it("never claims a card, search, promo, price, loyalty or one-time-code field", () => {
		expect(scores.hardZero).toEqual([]);
	});

	it("scores at least the checked-in baseline on every slot", () => {
		const drops: string[] = [];
		for (const [cls, floor] of Object.entries(baseline.precision as Record<string, number>)) {
			if ((scores.precision[cls] ?? 0) < floor)
				drops.push(`precision ${cls}: ${scores.precision[cls]} < ${floor}`);
		}
		for (const [cls, floor] of Object.entries(baseline.recall as Record<string, number>)) {
			if ((scores.recall[cls] ?? 0) < floor)
				drops.push(`recall ${cls}: ${scores.recall[cls]} < ${floor}`);
		}
		if (scores.sections < baseline.sections)
			drops.push(`sections: ${scores.sections} < ${baseline.sections}`);
		expect(drops).toEqual([]);
	});
});
