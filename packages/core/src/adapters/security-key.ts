/**
 * Bramble's own security-key prompt, for a platform that talks to the key itself and so has no OS
 * or browser dialog to ask for the touch and the PIN: the desktop app on macOS and Linux. Absent
 * everywhere else, where the prompt does not render. See docs/security-keys-desktop-firefox.md.
 */

/** What the key needs next, as the platform reports it. */
export interface SecurityKeyStatus {
	state:
		| "insert"
		| "touch"
		| "choose"
		| "pin"
		| "pin-wrong"
		| "pin-blocked"
		| "pin-auth-blocked"
		| "pin-create"
		| "no-access"
		| "done";
	/** PIN tries left before the key blocks it, when the key says. */
	attemptsLeft?: number;
}

export interface SecurityKeyPromptAdapter {
	/** Follow the ceremony in flight; returns an unsubscribe. */
	onStatus(cb: (status: SecurityKeyStatus) => void): () => void;
	/** Answer the key's request for its PIN. */
	submitPin(pin: string): Promise<void>;
	/** Give a key that has no PIN yet its first one. */
	createPin(pin: string): Promise<void>;
	cancel(): Promise<void>;
}
