import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { KeyRound } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { SecurityKeyStatus } from "../../adapters/security-key";
import { usePlatform } from "../../context/PlatformContext";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";

/**
 * Asks for the touch and the PIN when the platform talks to a security key itself (the desktop
 * app on macOS and Linux), so the PIN is typed into Bramble and nowhere else. Follows the
 * platform's status updates; renders nothing where the OS or browser has its own dialog. See
 * docs/security-keys-desktop-firefox.md.
 */
export function SecurityKeyPrompt() {
	const prompt = usePlatform().securityKeyPrompt;
	const [status, setStatus] = useState<SecurityKeyStatus | null>(null);

	useEffect(() => {
		if (!prompt) return;
		return prompt.onStatus((next) =>
			setStatus((current) => {
				if (next.state !== "done") return next;
				// The ceremony is over, but advice about the key stays until it is read.
				return current && LASTING.has(current.state) ? current : null;
			}),
		);
	}, [prompt]);

	if (!prompt || !status) return null;
	const lasting = LASTING.has(status.state);
	const close = () => setStatus(null);
	const cancel = () => {
		void prompt.cancel();
		setStatus(null);
	};

	return (
		<Modal open onClose={lasting ? close : cancel}>
			<div className="p-5 space-y-4">
				<div className="flex items-start gap-3">
					<div className="flex items-center justify-center w-9 h-9 rounded-lg bg-primary/10 shrink-0">
						<KeyRound className="w-4 h-4 text-primary" />
					</div>
					<div className="min-w-0 pt-1.5">
						<StatusText status={status} />
					</div>
				</div>
				{status.state === "pin" || status.state === "pin-wrong" ? (
					<PinForm
						// A new request (a wrong PIN) starts a fresh field, never a resend.
						key={`${status.state}-${status.attemptsLeft ?? ""}`}
						attemptsLeft={status.attemptsLeft}
						onSubmit={(pin) => void prompt.submitPin(pin)}
						onCancel={cancel}
					/>
				) : status.state === "pin-create" ? (
					<NewPinForm onSubmit={(pin) => void prompt.createPin(pin)} onCancel={cancel} />
				) : (
					<div className="flex justify-end">
						<Button variant="secondary" size="sm" onClick={lasting ? close : cancel}>
							{lasting ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
						</Button>
					</div>
				)}
			</div>
		</Modal>
	);
}

/** Shown until closed: what they say still holds after the ceremony ends. */
const LASTING = new Set<SecurityKeyStatus["state"]>([
	"pin-blocked",
	"pin-auth-blocked",
	"no-access",
]);

const LINUX_HELP = "https://bramble.sh/docs/unlock-methods#security-keys-on-linux";

function StatusText({ status }: { status: SecurityKeyStatus }): ReactNode {
	const line = (text: ReactNode) => <p className="text-sm">{text}</p>;
	switch (status.state) {
		case "insert":
			return line(<Trans>Insert your security key</Trans>);
		case "touch":
		case "done":
			return line(<Trans>Touch your security key</Trans>);
		case "choose":
			return line(<Trans>Touch the key you want to use</Trans>);
		case "pin":
			return line(<Trans>Enter your security key's PIN</Trans>);
		case "pin-wrong":
			return line(<Trans>Wrong PIN</Trans>);
		case "pin-blocked":
			return line(<Trans>This key's PIN is blocked. Reset the key to use it again.</Trans>);
		case "pin-auth-blocked":
			return line(<Trans>Unplug your key, plug it back in, and try again.</Trans>);
		case "pin-create":
			return line(<Trans>Create a PIN for this key</Trans>);
		case "no-access":
			return (
				<>
					{line(<Trans>Bramble can't open your security key.</Trans>)}
					<a
						href={LINUX_HELP}
						target="_blank"
						rel="noreferrer"
						className="text-xs text-primary underline underline-offset-2"
					>
						<Trans>How to fix this</Trans>
					</a>
				</>
			);
	}
}

const inputClass =
	"w-full px-3 py-1.5 text-sm rounded-lg border border-input-border bg-transparent focus:outline-none focus:border-primary";

function PinForm({
	attemptsLeft,
	onSubmit,
	onCancel,
}: {
	attemptsLeft?: number;
	onSubmit: (pin: string) => void;
	onCancel: () => void;
}) {
	const [pin, setPin] = useState("");
	const [sent, setSent] = useState(false);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (sent || !pin) return;
		setSent(true);
		onSubmit(pin);
		setPin("");
	};
	return (
		<form className="space-y-2" onSubmit={submit}>
			<label htmlFor="security-key-pin" className="block text-xs text-muted-foreground">
				<Trans>PIN</Trans>
			</label>
			<input
				id="security-key-pin"
				type="password"
				autoComplete="off"
				autoFocus
				value={pin}
				onChange={(e) => setPin(e.target.value)}
				disabled={sent}
				className={inputClass}
			/>
			{attemptsLeft !== undefined && (
				<p className="text-xs text-muted-foreground">
					<Plural value={attemptsLeft} one="# try left" other="# tries left" />
				</p>
			)}
			<div className="flex justify-end gap-2">
				<Button type="button" variant="secondary" size="sm" onClick={onCancel}>
					<Trans>Cancel</Trans>
				</Button>
				<Button type="submit" variant="primary" size="sm" disabled={sent || !pin}>
					<Trans>Continue</Trans>
				</Button>
			</div>
		</form>
	);
}

/** CTAP2's floor; a key may ask for more, and then says so by refusing. */
const MIN_PIN_LENGTH = 4;

function NewPinForm({
	onSubmit,
	onCancel,
}: {
	onSubmit: (pin: string) => void;
	onCancel: () => void;
}) {
	const { t } = useLingui();
	const [pin, setPin] = useState("");
	const [confirm, setConfirm] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [sent, setSent] = useState(false);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (sent) return;
		if (pin.length < MIN_PIN_LENGTH) return setError(t`Use at least 4 characters.`);
		if (pin !== confirm) return setError(t`The PINs don't match.`);
		setError(null);
		setSent(true);
		onSubmit(pin);
		setPin("");
		setConfirm("");
	};
	return (
		<form className="space-y-2" onSubmit={submit}>
			<label htmlFor="security-key-new-pin" className="block text-xs text-muted-foreground">
				<Trans>New PIN</Trans>
			</label>
			<input
				id="security-key-new-pin"
				type="password"
				autoComplete="new-password"
				autoFocus
				value={pin}
				onChange={(e) => setPin(e.target.value)}
				disabled={sent}
				className={inputClass}
			/>
			<label htmlFor="security-key-confirm-pin" className="block text-xs text-muted-foreground">
				<Trans>Confirm PIN</Trans>
			</label>
			<input
				id="security-key-confirm-pin"
				type="password"
				autoComplete="new-password"
				value={confirm}
				onChange={(e) => setConfirm(e.target.value)}
				disabled={sent}
				className={inputClass}
			/>
			{error && <p className="text-xs text-destructive">{error}</p>}
			<div className="flex justify-end gap-2">
				<Button type="button" variant="secondary" size="sm" onClick={onCancel}>
					<Trans>Cancel</Trans>
				</Button>
				<Button type="submit" variant="primary" size="sm" disabled={sent}>
					<Trans>Set PIN</Trans>
				</Button>
			</div>
		</form>
	);
}
