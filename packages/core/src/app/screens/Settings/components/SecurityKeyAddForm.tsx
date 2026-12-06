import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { type FormEvent, useState } from "react";
import { SecurityKeyPinError } from "../../../../adapters/security-key";
import { usePlatform } from "../../../../context/PlatformContext";
import { useVault } from "../../../../hooks/useVault";
import { KeyStatusLine } from "../../../components/KeyStatusLine";
import { Button } from "../../../components/ui/button";
import { securityKeyErrorText, useKeyStatus } from "../../../hooks/useSecurityKeyPin";

/** CTAP2's floor; a key may ask for more, and then says so by refusing. */
const MIN_PIN_LENGTH = 4;

const inputClass =
	"w-full px-3 py-1.5 text-xs rounded-lg border border-input-border bg-transparent focus:outline-none focus:border-primary";

/**
 * Adding a security key in the desktop app: a name, the key's PIN typed right here, and one
 * touch. A key with no PIN yet is given one first. Where Windows asks for the PIN in its own
 * dialog, there is no PIN field. See docs/security-keys-desktop-firefox.md, section 6.
 */
export function SecurityKeyAddForm({
	onDone,
	onCancel,
}: {
	onDone: () => void;
	onCancel: () => void;
}) {
	const { registerWebauthnKey } = useVault();
	const keyPin = usePlatform().securityKeyPin;
	const status = useKeyStatus(keyPin);
	const { t } = useLingui();
	const [label, setLabel] = useState("");
	const [pin, setPin] = useState("");
	const [newPin, setNewPin] = useState("");
	const [confirm, setConfirm] = useState("");
	/** The key has no PIN yet, so the form asks for a new one. */
	const [choosing, setChoosing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (busy) return;
		let opts: { pin?: string; newPin?: string } = {};
		if (keyPin && choosing) {
			if (newPin.length < MIN_PIN_LENGTH) return setError(i18n._(msg`Use at least 4 characters.`));
			if (newPin !== confirm) return setError(i18n._(msg`The PINs don't match.`));
			opts = { newPin };
		} else if (keyPin) {
			if (!pin) return setError(i18n._(msg`Enter your security key's PIN.`));
			opts = { pin };
		}
		setError(null);
		setBusy(true);
		try {
			await registerWebauthnKey(label.trim() || i18n._(msg`Security key`), "securityKey", opts);
			onDone();
		} catch (err) {
			if (err instanceof SecurityKeyPinError && err.trouble === "not-set") setChoosing(true);
			else setError(securityKeyErrorText(err));
			setPin("");
		} finally {
			setBusy(false);
		}
	};

	return (
		<form className="ml-12 mt-3 space-y-2" onSubmit={submit}>
			<label htmlFor="security-key-name" className="sr-only">
				<Trans>Name this key (optional)</Trans>
			</label>
			<input
				id="security-key-name"
				type="text"
				autoFocus
				value={label}
				onChange={(e) => setLabel(e.target.value)}
				placeholder={t`Name this key (optional)`}
				className={inputClass}
				disabled={busy}
			/>
			{keyPin && !choosing && (
				<>
					<label
						htmlFor="security-key-pin"
						className="block text-[0.6875rem] text-muted-foreground"
					>
						<Trans>Security key PIN</Trans>
					</label>
					<input
						id="security-key-pin"
						type="password"
						autoComplete="off"
						value={pin}
						onChange={(e) => setPin(e.target.value)}
						className={inputClass}
						disabled={busy}
					/>
				</>
			)}
			{keyPin && choosing && (
				<>
					<p className="text-xs">
						<Trans>This key has no PIN yet. Choose one.</Trans>
					</p>
					<label
						htmlFor="security-key-new-pin"
						className="block text-[0.6875rem] text-muted-foreground"
					>
						<Trans>New PIN</Trans>
					</label>
					<input
						id="security-key-new-pin"
						type="password"
						autoComplete="new-password"
						value={newPin}
						onChange={(e) => setNewPin(e.target.value)}
						className={inputClass}
						disabled={busy}
					/>
					<label
						htmlFor="security-key-confirm-pin"
						className="block text-[0.6875rem] text-muted-foreground"
					>
						<Trans>Confirm PIN</Trans>
					</label>
					<input
						id="security-key-confirm-pin"
						type="password"
						autoComplete="new-password"
						value={confirm}
						onChange={(e) => setConfirm(e.target.value)}
						className={inputClass}
						disabled={busy}
					/>
				</>
			)}
			{busy && <KeyStatusLine state={status} />}
			{error && <p className="text-xs text-destructive">{error}</p>}
			<div className="flex flex-wrap gap-2">
				<Button type="submit" variant="primary" size="sm" disabled={busy}>
					{busy ? t`Adding…` : t`Add key`}
				</Button>
				<Button type="button" variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
					<Trans>Cancel</Trans>
				</Button>
			</div>
			{keyPin && (
				<p className="text-[0.6875rem] text-muted-foreground">
					<Trans>Adding a key asks for its PIN and one touch.</Trans>
				</p>
			)}
		</form>
	);
}
