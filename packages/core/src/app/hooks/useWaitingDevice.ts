import { useEffect, useState } from "react";
import { usePlatform } from "../../context/PlatformContext";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { admissionStore, cardDevice, type WaitingDevice } from "../../sync/admission-store";
import type { RosterPayload } from "../../sync/roster";

/** The waiting device the card names, and whether this device has its key, so the card offers a
 * review rather than the master password. */
export interface CardWaiting {
	device: WaitingDevice;
	keyed: boolean;
}

/**
 * The device the vault list's card names (see cardDevice). Read again whenever the roster, the key
 * or the waiting list changes. See docs/p2p-sync-revocation-hardening.md, "Group admission key".
 */
export function useWaitingDevice(): CardWaiting | null {
	const { storage, shell } = usePlatform();
	const { syncKey } = useVaultRegistry();
	const [newest, setNewest] = useState<CardWaiting | null>(null);
	useEffect(() => {
		let live = true;
		const read = () => {
			const store = admissionStore(storage, syncKey);
			void Promise.all([
				store.waiting(),
				store.state(),
				storage.getMeta<{ roster: RosterPayload }>(syncKey("sync.group")),
			])
				.then(([list, state, group]) => {
					const device = group ? cardDevice(list, group.roster, state) : null;
					if (live) setNewest(device && { device, keyed: state !== null });
				})
				.catch(() => {});
		};
		read();
		const offEvent = shell.onSyncEvent?.((e) => {
			if (e.kind === "roster" || e.kind === "joined" || e.kind === "enrolled") read();
		});
		const offMeta = ["sync.waiting", "sync.introduced", "sync.admission", "sync.group"].map((k) =>
			storage.subscribeMeta?.(syncKey(k), read),
		);
		return () => {
			live = false;
			offEvent?.();
			for (const off of offMeta) off?.();
		};
	}, [storage, shell, syncKey]);
	return newest;
}
