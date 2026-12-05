import type { SecurityKeyPromptAdapter, SecurityKeyStatus } from "@core/adapters/security-key";
import { base64ToBytes, bytesToBase64 } from "@core/util/bytes";
import { UNLOCK_RP_ID } from "@core/vault/reserved-rp";
import {
	setWebauthnBackend,
	setWebauthnRpId,
	type WebauthnBackend,
} from "@core/vault/webauthn-ceremony";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { onVaultStateChange } from "./vault-session";

// The desktop app's webview has no usable WebAuthn, so core's key ceremonies run through Rust,
// which reaches the key itself (src-tauri/src/security_key). On macOS and Linux Bramble's own
// prompt asks for the touch and the PIN; Windows draws its own dialog. Security keys only: the
// desktop's Touch ID / Windows Hello is its own OS-gated unlock, not a slot.
// See docs/security-keys-desktop-firefox.md.

interface KeyError {
	code: string;
	message: string;
}

/** A Rust rejection, as core reads errors: WebAuthn's NotAllowedError for a cancel or timeout,
 * so its copy applies unchanged, and the command's own message otherwise. */
function asError(rejection: unknown): Error {
	const { code, message } = (rejection ?? {}) as Partial<KeyError>;
	const text = message ?? String(rejection);
	return code === "NotAllowedError" ? new DOMException(text, "NotAllowedError") : new Error(text);
}

async function call<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
	try {
		return await invoke<T>(cmd, args);
	} catch (e) {
		throw asError(e);
	}
}

interface CreateOut {
	rawIdB64: string;
	prfEnabled: boolean | null;
	prfFirstB64: string | null;
	uv: boolean;
}

interface GetOut {
	rawIdB64: string;
	prfFirstB64: string | null;
	uv: boolean;
}

export const desktopWebauthnBackend: WebauthnBackend = {
	async create({ rpId, userName, userId, salt, selection }) {
		// Platform keys are browser-only; the native side always asks a new key for its PIN.
		if (
			selection.authenticatorAttachment === "platform" ||
			selection.userVerification !== "required"
		) {
			throw new Error("Bramble Desktop adds security keys only, with their PIN.");
		}
		const out = await call<CreateOut>("security_key_create", {
			rpId: requireRpId(rpId),
			userName,
			userIdB64: bytesToBase64(userId),
			saltB64: bytesToBase64(salt),
		});
		return {
			rawId: base64ToBytes(out.rawIdB64),
			...(out.prfEnabled === null ? {} : { prfEnabled: out.prfEnabled }),
			...(out.prfFirstB64 ? { prfFirst: base64ToBytes(out.prfFirstB64) } : {}),
			uv: out.uv,
			// A USB security key is never backed up anywhere.
			synced: false,
		};
	},

	async get({ rpId, allow, salt, userVerification }) {
		const out = await call<GetOut>("security_key_get", {
			rpId: requireRpId(rpId),
			allow: allow.map((a) => ({
				credentialIdB64: bytesToBase64(a.credentialId),
				saltB64: bytesToBase64(a.salt ?? salt),
			})),
			saltB64: bytesToBase64(salt),
			userVerification,
		});
		return {
			rawId: base64ToBytes(out.rawIdB64),
			...(out.prfFirstB64 ? { prfFirst: base64ToBytes(out.prfFirstB64) } : {}),
			uv: out.uv,
		};
	},
};

/** The desktop has no implicit origin to fall back on; installSecurityKeys sets the shared one. */
function requireRpId(rpId: string | undefined): string {
	if (!rpId) throw new Error("No rpID is installed for security keys.");
	return rpId;
}

export const desktopSecurityKeyPrompt: SecurityKeyPromptAdapter = {
	onStatus(cb) {
		const stop = listen<SecurityKeyStatus>("security-key-status", (event) => cb(event.payload));
		return () => {
			void stop.then((unlisten) => unlisten()).catch(() => {});
		};
	},
	submitPin: (pin) => invoke("security_key_pin", { pin }),
	createPin: (pin) => invoke("security_key_set_pin", { pin }),
	cancel: () => invoke("security_key_cancel"),
};

/**
 * Point core's key ceremonies at Rust, before the first render (useWebauthnUnlock reads this
 * once). A build that cannot reach a key installs nothing, so the feature stays hidden. A lock
 * mid-ceremony (auto-lock while adding a key) ends the ceremony with it.
 */
export async function installSecurityKeys(): Promise<void> {
	const available = await invoke<boolean>("security_key_available").catch(() => false);
	if (!available) return;
	setWebauthnRpId(UNLOCK_RP_ID, { implicitUsable: false });
	setWebauthnBackend(desktopWebauthnBackend);
	onVaultStateChange((locked) => {
		if (locked) void invoke("security_key_cancel").catch(() => {});
	});
}
