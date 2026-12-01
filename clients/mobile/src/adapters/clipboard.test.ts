import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { written, sensitive, meta, platform } = vi.hoisted(() => ({
	written: [] as string[],
	sensitive: [] as string[],
	meta: new Map<string, unknown>(),
	platform: { name: "ios" },
}));

vi.mock("@capacitor/clipboard", () => ({
	Clipboard: {
		write: vi.fn(async ({ string }: { string: string }) => {
			written.push(string);
		}),
	},
}));
vi.mock("@capacitor/core", () => ({
	Capacitor: { getPlatform: () => platform.name },
	registerPlugin: () => ({
		copy: async ({ text }: { text: string }) => {
			sensitive.push(text);
		},
	}),
}));
vi.mock("./storage", () => ({
	mobileStorage: { getMeta: async (k: string) => meta.get(k) },
}));

const { mobileClipboard } = await import("./clipboard");

beforeEach(() => {
	vi.useFakeTimers();
	written.length = 0;
	sensitive.length = 0;
	meta.clear();
	platform.name = "ios";
});
afterEach(() => vi.useRealTimers());

// Settings' "Clipboard auto-clear" was shown on phones but a fixed 30 s applied regardless.
describe("clipboard auto-clear", () => {
	it("clears after the time chosen in Settings", async () => {
		meta.set("pref.clipboardClearSeconds", 60);
		await mobileClipboard.copy("s3cret");
		await vi.advanceTimersByTimeAsync(30_000);
		expect(written).toEqual(["s3cret"]);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(written).toEqual(["s3cret", ""]);
	});

	it("falls back to 30 seconds when nothing is chosen", async () => {
		await mobileClipboard.copy("s3cret");
		await vi.advanceTimersByTimeAsync(30_000);
		expect(written).toEqual(["s3cret", ""]);
	});

	it("leaves a newer copy alone until its own time is up", async () => {
		meta.set("pref.clipboardClearSeconds", 60);
		await mobileClipboard.copy("first");
		await vi.advanceTimersByTimeAsync(45_000);
		await mobileClipboard.copy("second");
		await vi.advanceTimersByTimeAsync(45_000);
		expect(written).toEqual(["first", "second"]);
		await vi.advanceTimersByTimeAsync(15_000);
		expect(written).toEqual(["first", "second", ""]);
	});
});

// Keyboards' clipboard history showed copied passwords in plain text (#295).
describe("Android", () => {
	it("copies secrets through the native plugin and runs no JS clear of its own", async () => {
		platform.name = "android";
		await mobileClipboard.copy("s3cret");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(sensitive).toEqual(["s3cret"]);
		expect(written).toEqual([]);
	});

	it("leaves plain copies to the ordinary clipboard", async () => {
		platform.name = "android";
		await mobileClipboard.copyPlain?.("https://example.com");
		expect(written).toEqual(["https://example.com"]);
		expect(sensitive).toEqual([]);
	});
});
