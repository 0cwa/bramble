#!/usr/bin/env node
// Vendor Chromium's autofill heuristics corpus at a pinned commit: real forms with the type and
// section Chromium expects for every field, which scores Bramble's identity detection
// (clients/extension/src/fixtures/heuristics.dom.test.ts, docs/identities.md "Measuring detection").
//
//   node scripts/vendor-heuristics-corpus.ts <chromium-commit-sha>
//
// The files are third-party data: they are downloaded into a new empty directory first and only
// ever read as text by the tests, never executed.

import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sha = process.argv[2];
if (!sha || !/^[0-9a-f]{40}$/.test(sha)) {
	console.error("usage: node scripts/vendor-heuristics-corpus.ts <40-hex chromium commit>");
	process.exit(2);
}

const CORPUS = "components/test/data/autofill/heuristics";
const target = resolve(import.meta.dirname, "../clients/extension/src/fixtures/heuristics");
const scratch = mkdtempSync(join(tmpdir(), "chromium-heuristics-"));

async function list(dir: string): Promise<string[]> {
	const url = `https://api.github.com/repos/chromium/chromium/contents/${CORPUS}/${dir}?ref=${sha}`;
	const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
	if (!res.ok) throw new Error(`listing ${dir}: ${res.status}`);
	const entries = (await res.json()) as { name: string; type: string }[];
	return entries.filter((e) => e.type === "file").map((e) => e.name);
}

async function fetchText(path: string): Promise<string> {
	const res = await fetch(`https://raw.githubusercontent.com/chromium/chromium/${sha}/${path}`);
	if (!res.ok) throw new Error(`fetching ${path}: ${res.status}`);
	return await res.text();
}

try {
	for (const dir of ["input", "output"]) {
		mkdirSync(join(scratch, dir), { recursive: true });
		for (const name of await list(dir)) {
			writeFileSync(join(scratch, dir, name), await fetchText(`${CORPUS}/${dir}/${name}`));
		}
	}
	writeFileSync(join(scratch, "LICENSE"), await fetchText("LICENSE"));

	rmSync(target, { recursive: true, force: true });
	for (const dir of ["input", "output"]) {
		mkdirSync(join(target, dir), { recursive: true });
		for (const name of readdirSync(join(scratch, dir))) {
			copyFileSync(join(scratch, dir, name), join(target, dir, name));
		}
	}
	copyFileSync(join(scratch, "LICENSE"), join(target, "LICENSE"));
	writeFileSync(
		join(target, "README.md"),
		`# Chromium's autofill heuristics corpus

Real forms, each with the field type and section Chromium's autofill expects for every field.
Bramble scores its identity detection against them (\`../heuristics.dom.test.ts\`). Vendored from
\`${CORPUS}\` at Chromium commit \`${sha}\` by \`scripts/vendor-heuristics-corpus.ts\`, under
Chromium's BSD licence (\`LICENSE\`). Test data only: never shipped, never executed.
`,
	);
	console.log(`vendored ${readdirSync(join(target, "input")).length} forms at ${sha}`);
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
