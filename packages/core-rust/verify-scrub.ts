// Exercises the extension's scrub-only WASM (wasm:build:scrub) against the freshly built bytes.
// See docs/attachment-metadata-scrubbing.md.
import { readFileSync } from "node:fs";
import init, { scrub_plan } from "../../clients/extension/public/wasm-scrub/file_scrub.js";

const wasmBytes = readFileSync(
	new URL("../../clients/extension/public/wasm-scrub/file_scrub_bg.wasm", import.meta.url),
);
await init({ module_or_path: wasmBytes });

type Plan = { outcome: string; edits: ({ start: number; len: number } | { bytes: Uint8Array })[] };

const assert = (label: string, ok: boolean) => {
	if (!ok) throw new Error(label);
	console.log(`  ok  ${label}`);
};

const photo = readFileSync(new URL("tests/fixtures/scrub/photo-gps.jpg", import.meta.url));
const plan = scrub_plan(photo) as Plan;
assert("a photo with GPS is scrubbed", plan.outcome === "scrubbed");
assert(
	"inserted bytes arrive as Uint8Array",
	plan.edits.every((e) => !("bytes" in e) || e.bytes instanceof Uint8Array),
);
const out = Buffer.concat(
	plan.edits.map((e) => ("bytes" in e ? e.bytes : photo.subarray(e.start, e.start + e.len))),
);
// 0x8825 is the GPS IFD pointer tag, in either byte order.
const gps = (b: Buffer) =>
	b.includes(Buffer.from([0x88, 0x25])) || b.includes(Buffer.from([0x25, 0x88]));
assert("the source carries a GPS IFD", gps(photo));
assert("the scrubbed copy carries none", !gps(out) && !out.includes(Buffer.from("Fixture")));
assert(
	"a TIFF is kept as unsupported",
	(scrub_plan(Buffer.from("II*\0\x08\0\0\0")) as Plan).outcome === "kept-unsupported",
);
assert(
	"text is not applicable",
	(scrub_plan(Buffer.from("hello")) as Plan).outcome === "not-applicable",
);
const pdf = readFileSync(new URL("tests/fixtures/scrub/scan.pdf", import.meta.url));
assert("a PDF is scrubbed in wasm too", (scrub_plan(pdf) as Plan).outcome === "scrubbed");
