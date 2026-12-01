import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { type Entry, useVaultState } from "../../hooks/useVault";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { displayLabel } from "../../vault/vault-registry";
import { useVaultTransfer } from "../hooks/useVaultTransfer";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Modal } from "./ui/modal";
import { VaultChoiceList } from "./VaultChoiceList";

/** Move entries into another vault, or copy them with "Keep a copy" ticked. */
export function MoveEntriesDialog({
	open,
	entries,
	onClose,
	onDone,
}: {
	open: boolean;
	entries: readonly Entry[];
	onClose: () => void;
	/** The move has started: the vault is switching to where the entries go. */
	onDone: () => void;
}) {
	const { activeId, vaults } = useVaultRegistry();
	const { conflicts } = useVaultState();
	const { start } = useVaultTransfer();
	const { t } = useLingui();
	const [keep, setKeep] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const index = vaults.findIndex((v) => v.id === activeId);
	const here = index >= 0 ? displayLabel(vaults[index]!, index) : "";
	// A move deletes here, which would take an entry's other versions with it.
	const blocked = !keep && entries.some((e) => conflicts.has(e.id));
	const count = entries.length;

	const pick = async (into: string) => {
		setBusy(true);
		setError(null);
		try {
			await start({ ids: entries.map((e) => e.id), into, keep });
			onDone();
		} catch (e) {
			setError(e instanceof Error && e.message ? e.message : t`These didn't move.`);
			setBusy(false);
		}
	};

	return (
		<Modal open={open} onClose={() => !busy && onClose()} className="max-w-sm">
			<div className="p-5 space-y-4">
				<h2 className="text-base font-medium">
					{keep ? (
						<Plural value={count} one="Copy # entry to" other="Copy # entries to" />
					) : (
						<Plural value={count} one="Move # entry to" other="Move # entries to" />
					)}
				</h2>
				<VaultChoiceList
					exclude={activeId}
					disabled={busy || blocked}
					onSelect={(id) => void pick(id)}
				/>
				<Checkbox checked={keep} onChange={setKeep}>
					<span className="text-sm">{t`Keep a copy in ${here}`}</span>
				</Checkbox>
				{blocked && (
					<p className="text-xs text-muted-foreground">
						<Trans>Resolve sync conflicts first, or keep a copy here.</Trans>
					</p>
				)}
				{error && <p className="text-xs text-destructive">{error}</p>}
				<div className="flex justify-end">
					<Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
						<Trans>Cancel</Trans>
					</Button>
				</div>
			</div>
		</Modal>
	);
}
