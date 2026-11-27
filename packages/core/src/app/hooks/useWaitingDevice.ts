import { useEffect, useState } from "react";
import { usePlatform } from "../../context/PlatformContext";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { admissionStore, type WaitingDevice } from "../../sync/admission-store";

/**
 * The newest device the open vault's group has waiting for this device to check, or null. Read
 * again whenever the roster or the waiting list changes. See docs/p2p-sync-revocation-hardening.md,
 * "Group admission key".
 */
export function useWaitingDevice(): WaitingDevice | null {
	const { storage, shell } = usePlatform();
	const { syncKey } = useVaultRegistry();
	const [newest, setNewest] = useState<WaitingDevice | null>(null);
	useEffect(() => {
		let live = true;
		const read = () =>
			void admissionStore(storage, syncKey)
				.waiting()
				.then((list) => {
					if (live) setNewest(list.at(-1) ?? null);
				})
				.catch(() => {});
		read();
		const offEvent = shell.onSyncEvent?.((e) => {
			if (e.kind === "roster" || e.kind === "joined" || e.kind === "enrolled") read();
		});
		const offMeta = storage.subscribeMeta?.(syncKey("sync.waiting"), read);
		return () => {
			live = false;
			offEvent?.();
			offMeta?.();
		};
	}, [storage, shell, syncKey]);
	return newest;
}
