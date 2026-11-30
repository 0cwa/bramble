// Scrubbing a picked file's metadata in the extension. See docs/attachment-metadata-scrubbing.md.
//
// The scrubber runs in a Worker of its own, spawned per file and terminated after: a parser trap
// there can't break the crypto host's wasm, hostile-file parsing never shares memory with a vault
// key, the memory a large file needs is freed, and the host keeps answering meanwhile.

import type { ScrubOutcome } from "@core/vault/file-mutations";

type Edit = { start: number; len: number } | { bytes: Uint8Array };

const OUTCOMES: readonly ScrubOutcome[] = [
	"scrubbed",
	"clean",
	"not-applicable",
	"kept-signed",
	"kept-encrypted",
	"kept-unreadable",
	"kept-unsupported",
];

const SCRUB_TIMEOUT_MS = 60_000;

function spawnScrubWorker(): Worker {
	return new Worker(new URL("./scrub-worker.ts", import.meta.url), { type: "module" });
}

/** The plan, if `data` is one this blob can take; otherwise null. */
function readPlan(data: unknown, size: number): { outcome: ScrubOutcome; edits: Edit[] } | null {
	if (typeof data !== "object" || data === null) return null;
	const { outcome, edits } = data as { outcome?: unknown; edits?: unknown };
	if (!OUTCOMES.includes(outcome as ScrubOutcome) || !Array.isArray(edits)) return null;
	const valid = edits.every((e) =>
		e && typeof e === "object" && "bytes" in e
			? e.bytes instanceof Uint8Array
			: Number.isSafeInteger(e?.start) &&
				Number.isSafeInteger(e?.len) &&
				e.start >= 0 &&
				e.len >= 0 &&
				e.start + e.len <= size,
	);
	return valid ? { outcome: outcome as ScrubOutcome, edits: edits as Edit[] } : null;
}

/** The file with its metadata removed, or the original whenever the worker can't say so. */
export async function scrubBlob(
	blob: Blob,
	spawn: () => Worker = spawnScrubWorker,
	timeoutMs = SCRUB_TIMEOUT_MS,
): Promise<{ blob: Blob; outcome: ScrubOutcome }> {
	const kept = { blob, outcome: "kept-unreadable" as const };
	let worker: Worker;
	try {
		worker = spawn();
	} catch {
		return kept;
	}
	try {
		const data = await new Promise<unknown>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("scrub timed out")), timeoutMs);
			const fail = () => {
				clearTimeout(timer);
				reject(new Error("scrub worker failed"));
			};
			worker.onmessage = (e: MessageEvent) => {
				clearTimeout(timer);
				resolve(e.data);
			};
			worker.onerror = fail;
			worker.onmessageerror = fail;
			worker.postMessage({ blob });
		});
		const plan = readPlan(data, blob.size);
		if (!plan) return kept;
		if (plan.outcome !== "scrubbed") return { blob, outcome: plan.outcome };
		const parts = plan.edits.map((e) =>
			"bytes" in e ? (e.bytes as BlobPart) : blob.slice(e.start, e.start + e.len),
		);
		return { blob: new Blob(parts), outcome: "scrubbed" };
	} catch {
		return kept;
	} finally {
		worker.terminate();
	}
}
