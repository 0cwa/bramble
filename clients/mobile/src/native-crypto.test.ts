import { describe, expect, it, vi } from "vitest";

// Control the NativeCrypto plugin that registerPlugin() returns at import time.
const native = vi.hoisted(() => ({
	mailboxId: vi.fn(async () => ({ value: "id" })),
	mailboxSeal: vi.fn(async () => ({ value: "sealed" })),
	mailboxOpen: vi.fn(async () => ({ value: "opened" })),
	pairingPakeStart: vi.fn(async () => ({ value: "Y" })),
	pairingPakeFinish: vi.fn(async () => ({ value: "T" })),
	pairingPakeVerify: vi.fn(async () => ({ value: true })),
}));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => native }));

const { loadNativeCrypto, nativeSyncCrypto } = await import("./native-crypto");

describe("native crypto: mailbox", () => {
	it("sends the mailbox calls to the native plugin by name and returns their value", async () => {
		const m = await loadNativeCrypto();
		expect(await m.mailbox_id("G")).toBe("id");
		expect(await m.mailbox_seal("G", "A", "P")).toBe("sealed");
		expect(await m.mailbox_open("G", "A", "S")).toBe("opened");
		expect(native.mailboxId).toHaveBeenCalledWith({ groupKeyB64: "G" });
		expect(native.mailboxSeal).toHaveBeenCalledWith({ groupKeyB64: "G", aad: "A", plaintext: "P" });
		expect(native.mailboxOpen).toHaveBeenCalledWith({ groupKeyB64: "G", aad: "A", sealedB64: "S" });
	});
});

describe("native crypto: pairing exchange", () => {
	it("sends the exchange to the native plugin with named arguments and returns its value", async () => {
		expect(await nativeSyncCrypto.pairing_pake_start(7, "pw", "salt", "S", true)).toBe("Y");
		expect(await nativeSyncCrypto.pairing_pake_finish(7, "peer")).toBe("T");
		expect(await nativeSyncCrypto.pairing_pake_verify(7, "tag")).toBe(true);
		expect(native.pairingPakeStart).toHaveBeenCalledWith({
			sessionId: 7,
			password: "pw",
			saltB64: "salt",
			ownStaticB64: "S",
			initiator: true,
		});
		expect(native.pairingPakeFinish).toHaveBeenCalledWith({ sessionId: 7, peerMessageB64: "peer" });
		expect(native.pairingPakeVerify).toHaveBeenCalledWith({ sessionId: 7, peerTagB64: "tag" });
	});
});
