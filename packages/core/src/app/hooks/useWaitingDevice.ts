import { useEffect, useState } from "react";
import { usePlatform } from "../../context/PlatformContext";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { admissionStore, cardDevice, type WaitingDevice } from "../../sync/admission-store";
import type { RosterPayload } from "../../sync/roster";

/**
 * The device the vault list's card names: the newest still waiting for this device to check, and
 * only while this device has no admission key. Read again whenever the roster, the key or the
 * waiting list changes. See docs/p2p-sync-revocation-hardening.md, "Group admission key".
 */
export function useWaitingDevice(): WaitingDevice | null {
	const { storage, shell } = usePlatform();
	const { syncKey } = useVaultRegistry();
	const [newest, setNewest] = useState<WaitingDevice | null>(null);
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
					if (live) setNewest(group ? cardDevice(list, group.roster, state) : null);
				})
				.catch(() => {});
		};
		read();
		const offEvent = shell.onSyncEvent?.((e) => {
			if (e.kind === "roster" || e.kind === "joined" || e.kind === "enrolled") read();
		});
		const offMeta = ["sync.waiting", "sync.admission", "sync.group"].map((k) =>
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
