import { describe, expect, it, vi } from "vitest";
import type { RosterPayload } from "../roster";
import type { MailboxContext } from "./context";
import { uploadWanted } from "./files";

// A key the roster accepts as a signing key (SIG_KEY_RE): 42 characters, then one of the allowed
// last ones, then "=".
const WANTER = `${"B".repeat(42)}A=`;
const HASH = "a".repeat(64);
const roster: RosterPayload = {
	devices: [
		{
			id: "late",
			publicKey: "pk-late",
			label: "Late",
			addedAt: 1,
			hlc: { wall: 1, counter: 0, node: "late" },
			sigKey: WANTER,
		},
	],
	revoked: [],
};

function context(deliver: () => Promise<unknown>) {
	const upload = vi.fn(async () => ({ stored: true, recipients: 1 }));
	const ctx = {
		api: {
			deliver: vi.fn(deliver),
			blobRequest: vi.fn(async () => ({ method: "PUT", url: "u", headers: {} })),
		},
		blobs: { store: { has: async () => true }, mover: { upload } },
	} as unknown as MailboxContext;
	return { ctx, upload };
}

describe("sending a wanted file", () => {
	it("asks the server to deliver a copy it holds, and sends no bytes", async () => {
		const { ctx, upload } = context(async () => ({ stored: true, recipients: 1 }));
		await uploadWanted(ctx, [{ hash: HASH, by: [WANTER] }], roster);
		expect(ctx.api.deliver).toHaveBeenCalledWith(HASH, [WANTER]);
		expect(upload).not.toHaveBeenCalled();
	});

	it("sends the bytes when the server won't deliver (it lacks the file, or is older)", async () => {
		const { ctx, upload } = context(async () => {
			throw new Error("not_found");
		});
		await uploadWanted(ctx, [{ hash: HASH, by: [WANTER] }], roster);
		expect(upload).toHaveBeenCalledOnce();
	});
});
