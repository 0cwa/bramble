import { beforeEach, describe, expect, it, vi } from "vitest";

// The desktop app reaches a security key through Rust (src-tauri/src/security_key), so core's
// WebAuthn ceremony runs through this backend instead of navigator.credentials. Bytes cross as
// base64, and a cancel or timeout must come back as WebAuthn's NotAllowedError for core's copy.

const h = vi.hoisted(() => ({
	calls: [] as { cmd: string; args: unknown }[],
	replies: {} as Record<string, unknown>,
	rejects: {} as Record<string, unknown>,
	onState: null as ((locked: boolean) => void) | null,
}));

vi.mock("@tauri-apps/api/core", () => ({
	invoke: async (cmd: string, args: unknown) => {
		h.calls.push({ cmd, args });
		if (cmd in h.rejects) throw h.rejects[cmd];
		return h.replies[cmd];
	},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("./vault-session", () => ({
	onVaultStateChange: (cb: (locked: boolean) => void) => {
		h.onState = cb;
		return () => {};
	},
}));

const { desktopWebauthnBackend, installSecurityKeys } = await import("./security-key");

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const KEY_SELECTION = { residentKey: "discouraged", userVerification: "required" } as const;

beforeEach(() => {
	h.calls = [];
	h.replies = {};
	h.rejects = {};
	h.onState = null;
});

describe("desktopWebauthnBackend", () => {
	it("asks the key for a credential with base64 bytes, and returns bytes", async () => {
		h.replies.security_key_create = {
			rawIdB64: b64([9, 9]),
			prfEnabled: true,
			prfFirstB64: null,
			uv: true,
		};
		const made = await desktopWebauthnBackend.create({
			rpId: "bramble.sh",
			userName: "YubiKey",
			userId: new Uint8Array([1, 2]),
			salt: new Uint8Array([3, 4]),
			selection: KEY_SELECTION,
		});

		expect(h.calls).toEqual([
			{
				cmd: "security_key_create",
				args: {
					rpId: "bramble.sh",
					userName: "YubiKey",
					userIdB64: b64([1, 2]),
					saltB64: b64([3, 4]),
				},
			},
		]);
		expect(made).toEqual({
			rawId: new Uint8Array([9, 9]),
			prfEnabled: true,
			uv: true,
			synced: false,
		});
	});

	it("turns a cancel or timeout into WebAuthn's NotAllowedError", async () => {
		h.rejects.security_key_create = { code: "NotAllowedError", message: "cancelled" };
		const made = desktopWebauthnBackend.create({
			rpId: "bramble.sh",
			userName: "YubiKey",
			userId: new Uint8Array([1]),
			salt: new Uint8Array([2]),
			selection: KEY_SELECTION,
		});
		await expect(made).rejects.toMatchObject({ name: "NotAllowedError" });
		expect(await made.catch((e) => e instanceof DOMException)).toBe(true);
	});

	it("keeps any other refusal's own message", async () => {
		h.rejects.security_key_get = { code: "PinBlocked", message: "This key's PIN is blocked." };
		await expect(
			desktopWebauthnBackend.get({
				rpId: "bramble.sh",
				allow: [{ credentialId: new Uint8Array([1]) }],
				salt: new Uint8Array([2]),
				userVerification: "required",
			}),
		).rejects.toThrow("This key's PIN is blocked.");
	});

	it("sends each key with its own salt, and the way to ask", async () => {
		h.replies.security_key_get = { rawIdB64: b64([7]), prfFirstB64: b64([5, 5]), uv: true };
		const got = await desktopWebauthnBackend.get({
			rpId: "bramble.sh",
			allow: [
				{ credentialId: new Uint8Array([7]), salt: new Uint8Array([8]) },
				{ credentialId: new Uint8Array([6]) },
			],
			salt: new Uint8Array([2]),
			userVerification: "discouraged",
		});

		expect(h.calls[0]).toEqual({
			cmd: "security_key_get",
			args: {
				rpId: "bramble.sh",
				allow: [
					{ credentialIdB64: b64([7]), saltB64: b64([8]) },
					{ credentialIdB64: b64([6]), saltB64: b64([2]) },
				],
				saltB64: b64([2]),
				userVerification: "discouraged",
			},
		});
		expect(got).toEqual({ rawId: new Uint8Array([7]), prfFirst: new Uint8Array([5, 5]), uv: true });
	});

	it("adds security keys only, never Touch ID as a slot", async () => {
		await expect(
			desktopWebauthnBackend.create({
				rpId: "bramble.sh",
				userName: "Touch ID",
				userId: new Uint8Array([1]),
				salt: new Uint8Array([2]),
				selection: {
					authenticatorAttachment: "platform",
					residentKey: "required",
					userVerification: "required",
				},
			}),
		).rejects.toThrow();
		expect(h.calls).toEqual([]);
	});
});

describe("installSecurityKeys", () => {
	it("cancels a ceremony when the vault locks", async () => {
		h.replies.security_key_available = true;
		await installSecurityKeys();
		h.onState?.(true);
		expect(h.calls.map((c) => c.cmd)).toContain("security_key_cancel");
	});

	it("installs nothing where this build cannot reach a key", async () => {
		h.replies.security_key_available = false;
		await installSecurityKeys();
		expect(h.onState).toBeNull();
	});
});
