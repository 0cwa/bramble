import {
	SecurityKeyError,
	type SecurityKeyPinAdapter,
	type SecurityKeyStatus,
	type SecurityKeyTrouble,
} from "@core/adapters/security-key";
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
// which reaches the key itself (src-tauri/src/security_key). On macOS and Linux the PIN is typed
// into Bramble's own field and goes with the request; Windows asks in its own dialog. Security
// keys only: the desktop's Touch ID / Windows Hello is its own OS-gated unlock, not a slot.
// See docs/security-keys-desktop-firefox.md.

interface KeyError {
	code: string;
	message: string;
	attemptsLeft?: number;
}

const PIN_TROUBLE: Record<string, SecurityKeyTrouble> = {
	PinWrong: "wrong",
	PinBlocked: "blocked",
	PinAuthBlocked: "auth-blocked",
	PinNotSet: "not-set",
	PinRequired: "required",
	PinPolicy: "policy",
	NoAccess: "no-access",
	Busy: "busy",
	AlreadyAdded: "already-added",
	NotSecurityKey: "not-security-key",
};

/** A Rust rejection, as core and the screens read errors: WebAuthn's NotAllowedError for a cancel
 * or timeout, so core's copy applies unchanged; PIN trouble as itself, for the screen to say in
 * place; the command's own message otherwise. */
function asError(rejection: unknown): Error {
	const { code, message, attemptsLeft } = (rejection ?? {}) as Partial<KeyError>;
	const text = message ?? String(rejection);
	if (code === "NotAllowedError") return new DOMException(text, "NotAllowedError");
	const trouble = code ? PIN_TROUBLE[code] : undefined;
	return trouble ? new SecurityKeyError(trouble, text, attemptsLeft) : new Error(text);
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
	async create({ rpId, userName, userId, salt, selection, pin, newPin, exclude }) {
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
			...(pin ? { pin } : {}),
			...(newPin ? { newPin } : {}),
			...(exclude?.length ? { excludeB64: exclude.map(bytesToBase64) } : {}),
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

	async get({ rpId, allow, salt, userVerification, pin }) {
		const out = await call<GetOut>("security_key_get", {
			rpId: requireRpId(rpId),
			allow: allow.map((a) => ({
				credentialIdB64: bytesToBase64(a.credentialId),
				saltB64: bytesToBase64(a.salt ?? salt),
			})),
			saltB64: bytesToBase64(salt),
			userVerification,
			...(pin ? { pin } : {}),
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

const desktopSecurityKeyPin: SecurityKeyPinAdapter = {
	onStatus(cb) {
		const stop = listen<SecurityKeyStatus>("security-key-status", (event) => cb(event.payload));
		return () => {
			void stop.then((unlisten) => unlisten()).catch(() => {});
		};
	},
	keyPresent: () => invoke<boolean>("security_key_present").catch(() => false),
	cancel: () => invoke("security_key_cancel"),
};

/**
 * Point core's key ceremonies at Rust, before the first render (useWebauthnUnlock reads this
 * once). Returns the PIN field's adapter where Bramble asks for the PIN itself (macOS, Linux),
 * nothing where Windows asks, and installs nothing where no key can be reached, so the feature
 * stays hidden. A lock mid-request (auto-lock while adding a key) ends the request with it.
 */
export async function installSecurityKeys(): Promise<SecurityKeyPinAdapter | undefined> {
	const support = await invoke<string>("security_key_support").catch(() => "none");
	if (support !== "inline" && support !== "system") {
		// Nothing can reach a key here (Windows until its webauthn.dll path ships). Without this,
		// core would fall back to the webview's own WebAuthn and register keys under an origin the
		// real path would never find again.
		setWebauthnRpId(undefined, { implicitUsable: false });
		return undefined;
	}
	setWebauthnRpId(UNLOCK_RP_ID, { implicitUsable: false });
	setWebauthnBackend(desktopWebauthnBackend);
	onVaultStateChange((locked) => {
		if (locked) void invoke("security_key_cancel").catch(() => {});
	});
	return support === "inline" ? desktopSecurityKeyPin : undefined;
}
