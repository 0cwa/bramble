import { Trans } from "@lingui/react/macro";
import { Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { usePlatform } from "../../../../context/PlatformContext";
import { useFlag } from "../../../../hooks/useFlag";
import { useVault } from "../../../../hooks/useVault";
import { SasDisplay } from "../../../components/SasDisplay";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/modal";
import { JoinCard } from "../../VaultSetup/components/JoinCard";

/** Pair this vault again after another device changed its key. See useVault.pairAgain. */
export function PairAgain({ onPaired }: { onPaired: () => void }) {
	const { shell } = usePlatform();
	const { pairAgain } = useVault();
	// Only a rotation makes a code this takes, and rotating is behind the same flag.
	const enabled = useFlag("rotateVaultSecret");
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [sas, setSas] = useState<{ digits: string; emoji?: number[] } | null>(null);

	useEffect(
		() =>
			shell.onSyncEvent((e) => {
				if (e.kind === "sas" && e.sas) setSas({ digits: e.sas, emoji: e.sasEmoji });
				else if (e.kind === "joined" || e.kind === "join-error") setSas(null);
			}),
		[shell],
	);

	if (!enabled) return null;

	return (
		<>
			<Button variant="secondary" size="sm" onClick={() => setOpen(true)} className="gap-1.5">
				<Link2 className="w-3.5 h-3.5" /> <Trans>Pair again</Trans>
			</Button>
			<Modal open={open} onClose={() => setOpen(false)} dismissable={!busy} className="max-w-md">
				<div className="space-y-3">
					{sas && (
						<div className="p-5 pb-0 space-y-3 text-center">
							<h2 className="text-base font-medium">
								<Trans>Check this matches</Trans>
							</h2>
							<p className="text-xs text-muted-foreground">
								<Trans>
									Your other device is showing the same symbols. Confirm it there only if they match
									these.
								</Trans>
							</p>
							<SasDisplay digits={sas.digits} emoji={sas.emoji} />
						</div>
					)}
					<JoinCard
						again
						busy={busy}
						error={null}
						onJoin={async (code, unlock) => {
							setBusy(true);
							try {
								await pairAgain(code, unlock.password);
								setOpen(false);
								onPaired();
							} finally {
								setBusy(false);
								setSas(null);
							}
						}}
					/>
				</div>
			</Modal>
		</>
	);
}
