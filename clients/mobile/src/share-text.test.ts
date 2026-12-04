import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
	calls: [] as string[],
	share: vi.fn(async (_options: { text?: string }) => ({ activityType: "" })),
}));

vi.mock("@capacitor/share", () => ({
	Share: {
		share: async (options: { text?: string }) => {
			h.calls.push(`share:${options.text}`);
			return h.share(options);
		},
	},
}));
vi.mock("./auto-lock", () => ({
	armFilePickGrace: () => h.calls.push("hold the lock"),
}));

const { shareText } = await import("./share-text");

beforeEach(() => {
	h.calls = [];
	h.share.mockReset();
	h.share.mockResolvedValue({ activityType: "" });
});

describe("sharing text", () => {
	it("holds off the lock, then opens the sheet with the text", async () => {
		await shareText("bramble-pair-1.abc");
		expect(h.calls).toEqual(["hold the lock", "share:bramble-pair-1.abc"]);
	});

	it("treats a dismissed sheet as nothing gone wrong", async () => {
		h.share.mockRejectedValueOnce(new Error("Share canceled"));
		await expect(shareText("code")).resolves.toBeUndefined();
	});

	it("passes on a real failure", async () => {
		h.share.mockRejectedValueOnce(new Error("Error sharing item"));
		await expect(shareText("code")).rejects.toThrow("Error sharing item");
	});
});
