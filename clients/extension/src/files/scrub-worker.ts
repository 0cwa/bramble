// The scrub worker: loads the scrub-only wasm, plans one file, and answers once. Spawned and
// terminated by scrub.ts for every file. It holds no keys.

interface ScrubWasm {
	default(input: { module_or_path: URL }): Promise<unknown>;
	scrub_plan(src: Uint8Array): {
		outcome: string;
		edits: ({ start: number; len: number } | { bytes: Uint8Array })[];
	};
}

self.onmessage = async (e: MessageEvent<{ blob: Blob }>) => {
	try {
		const base = self.location.origin;
		const wasm = (await import(
			/* @vite-ignore */ new URL("/wasm-scrub/file_scrub.js", base).href
		)) as ScrubWasm;
		await wasm.default({ module_or_path: new URL("/wasm-scrub/file_scrub_bg.wasm", base) });
		const plan = wasm.scrub_plan(new Uint8Array(await e.data.blob.arrayBuffer()));
		const transfer = plan.edits.flatMap((edit) => ("bytes" in edit ? [edit.bytes.buffer] : []));
		self.postMessage(plan, { transfer });
	} catch (err) {
		self.postMessage({ error: String(err) });
	}
};
