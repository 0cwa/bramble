import { Trans, useLingui } from "@lingui/react/macro";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "./ui/button";

export interface WaitingDeviceNotice {
	/** The waiting device's name, as the joiner gave it. */
	label: string;
	/** This device has its group admission key: the waiting device is ready for the user to review in
	 * Settings. Without one, the master password lets in what it can. */
	keyed: boolean;
	/** Open Settings > Sync, where the device is let in or removed. */
	onOpen(): void;
	onClose(): void;
}

/** A device this one can't check until its master password is typed, or one ready to be reviewed and
 * let in from Settings. Never lets a device in by itself. Styled like UpdateCard. */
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
			<Button variant="primary" size="sm" onClick={notice.onOpen}>
				{notice.keyed ? <Trans>Review</Trans> : <Trans>Enter master password</Trans>}
			</Button>
		</div>
	);
}
