import { afterEach, describe, expect, it, vi } from "vitest";
import { scrubBlob } from "./scrub";

// The host side of the scrub worker: one worker per file, the plan applied by slicing the
// original, and the original kept whenever the worker can't give a usable answer.

type Reply = { data: unknown } | { error: true } | null;

function fakeWorker(reply: Reply) {
	const w = {
		terminated: false,
		posted: [] as unknown[],
		onmessage: null as ((e: { data: unknown }) => void) | null,
		onerror: null as ((e: unknown) => void) | null,
		onmessageerror: null as ((e: unknown) => void) | null,
		postMessage(msg: unknown) {
			w.posted.push(msg);
			queueMicrotask(() => {
				if (reply === null) return;
				if ("error" in reply) w.onerror?.({ message: "RuntimeError: unreachable" });
				else w.onmessage?.({ data: reply.data });
			});
		},
		terminate() {
			w.terminated = true;
		},
	};
	return w;
}

const text = async (b: Blob) => new TextDecoder().decode(await b.arrayBuffer());

afterEach(() => vi.useRealTimers());

describe("scrubBlob", () => {
	it("applies a scrubbed plan by slicing", async () => {
		const w = fakeWorker({
			data: {
				outcome: "scrubbed",
				edits: [
					{ start: 0, len: 2 },
					{ bytes: new TextEncoder().encode("XY") },
					{ start: 4, len: 2 },
				],
			},
		});
		const out = await scrubBlob(new Blob(["abcdef"]), () => w as unknown as Worker);
		expect(out.outcome).toBe("scrubbed");
		expect(await text(out.blob)).toBe("abXYef");
		expect(w.terminated).toBe(true);
	});

	it("keeps the original for every other outcome", async () => {
		for (const outcome of ["clean", "not-applicable", "kept-signed"]) {
			const original = new Blob(["abc"]);
			const w = fakeWorker({ data: { outcome, edits: [] } });
			const out = await scrubBlob(original, () => w as unknown as Worker);
			expect(out).toEqual({ blob: original, outcome });
			expect(w.terminated).toBe(true);
		}
	});

	it("a worker that throws gives kept-unreadable", async () => {
		const original = new Blob(["abc"]);
		const w = fakeWorker({ error: true });
		const out = await scrubBlob(original, () => w as unknown as Worker);
		expect(out).toEqual({ blob: original, outcome: "kept-unreadable" });
		expect(w.terminated).toBe(true);
	});

	it("a malformed answer gives kept-unreadable", async () => {
		const original = new Blob(["abc"]);
		for (const data of [
			{ outcome: "made-up", edits: [] },
			{ outcome: "scrubbed", edits: [{ start: 5, len: 9 }] },
			"nope",
		]) {
			const out = await scrubBlob(original, () => fakeWorker({ data }) as unknown as Worker);
			expect(out).toEqual({ blob: original, outcome: "kept-unreadable" });
		}
	});

	it("times out", async () => {
		vi.useFakeTimers();
		const original = new Blob(["abc"]);
		const w = fakeWorker(null);
		const pending = scrubBlob(original, () => w as unknown as Worker, 1000);
		await vi.advanceTimersByTimeAsync(1001);
		expect(await pending).toEqual({ blob: original, outcome: "kept-unreadable" });
		expect(w.terminated).toBe(true);
	});
});
