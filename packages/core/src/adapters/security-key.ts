/**
 * A security key's PIN typed into Bramble itself, for a platform that talks to the key directly
 * and so has no OS or browser dialog to ask for it: the desktop app on macOS and Linux. The PIN
 * goes with the request; this adapter only says what the key needs next and whether one is
 * plugged in. Absent everywhere else. See docs/security-keys-desktop-firefox.md.
 */

/** What the key needs from the user right now. */
export interface SecurityKeyStatus {
	state: "insert" | "touch" | "choose" | "done";
}

export interface SecurityKeyPinAdapter {
	/** Follow the request in flight; returns an unsubscribe. */
	onStatus(cb: (status: SecurityKeyStatus) => void): () => void;
	/** Whether a security key is plugged in, so the unlock screen can ask for its PIN first. */
	keyPresent(): Promise<boolean>;
	cancel(): Promise<void>;
}

/** Why a request carrying a PIN came back, for the screen to say in place. */
export type SecurityKeyPinTrouble =
	| "wrong"
	| "blocked"
	| "auth-blocked"
	| "not-set"
	| "required"
	| "policy";

export class SecurityKeyPinError extends Error {
	constructor(
		readonly trouble: SecurityKeyPinTrouble,
		message: string,
		/** PIN tries left before the key blocks it, when the key says. */
		readonly attemptsLeft?: number,
	) {
		super(message);
		this.name = "SecurityKeyPinError";
	}
}
