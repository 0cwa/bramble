import { Trans, useLingui } from "@lingui/react/macro";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "./ui/button";

export interface WaitingDeviceNotice {
	/** The waiting device's name, as the joiner gave it. */
	label: string;
	onEnterPassword(): void;
	/** Set for a device that introduced itself and that this one can check: the user lets it in. */
	onLetIn?(): void;
	onClose(): void;
}

/** A device this one can't check until its master password is typed, or one that introduced itself
 * for the user to let in. Styled like UpdateCard. */
export function WaitingDeviceCard({ notice }: { notice: WaitingDeviceNotice }) {
	const { t } = useLingui();
	const label = notice.label;
	return (
		<div className="relative shrink-0 mt-3 rounded-lg border border-border bg-muted/40 p-3 space-y-2">
			<Button
				variant="ghost"
				size="none"
				onClick={notice.onClose}
				aria-label={t`Dismiss`}
				className="absolute top-1.5 right-1.5 p-1.5 text-muted-foreground"
			>
				<X className="w-3.5 h-3.5" />
			</Button>
			<p className="flex items-center gap-1.5 pr-6 text-sm">
				<ShieldCheck className="w-4 h-4 shrink-0 text-primary" />
				{t`${label} is waiting to sync with this device`}
			</p>
			{notice.onLetIn ? (
				<Button variant="primary" size="sm" onClick={notice.onLetIn}>
					<Trans>Let in</Trans>
				</Button>
			) : (
				<Button variant="primary" size="sm" onClick={notice.onEnterPassword}>
					<Trans>Enter master password</Trans>
				</Button>
			)}
		</div>
	);
}
