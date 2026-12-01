import { useLingui } from "@lingui/react/macro";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { usePlatform } from "../../context/PlatformContext";
import { useSyncedSettings } from "../../hooks/synced-settings";
import { useVault, useVaultActions } from "../../hooks/useVault";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { formatHlc } from "../../sync/hlc";
import { type Carry, collectCarry, placeCarry } from "../../vault/combine-into";
import {
	allLanded,
	type MoveOut,
	openMoveOut,
	parseLanded,
	removable,
	sealMoveOut,
	TRANSFER_LANDED_KEY,
	TRANSFER_OUT_KEY,
} from "../../vault/transfer";
import { displayLabel } from "../../vault/vault-registry";
import { useToast } from "../components/ui/toast";

/** A move or copy waiting for the vault it goes to to be unlocked. */
export interface PendingTransfer {
	id: string;
	from: string;
	into: string;
	/** Copy: nothing leaves the source. */
	keep: boolean;
}

interface VaultTransferApi {
	pending: PendingTransfer | null;
	/** Carry these entries out of the open vault and switch to `into`, which takes them once
	 * unlocked. */
	start(opts: { ids: readonly string[]; into: string; keep: boolean }): Promise<void>;
	/** Give up on the waiting move, and go back to the vault it came from. */
	cancel(): void;
}

const VaultTransferContext = createContext<VaultTransferApi>({
	pending: null,
	start: async () => {},
	cancel: () => {},
});

export const useVaultTransfer = () => useContext(VaultTransferContext);

/**
 * Moves and copies between vaults, which take two unlocks because one vault's key is held at a
 * time. The carry waits here, above the router, while the target is unlocked. A move's source
 * deletes what moved the next time it is open, once the target has said it holds every entry.
 * See docs/multiple-vaults.md "Moving and copying entries between vaults".
 */
export function VaultTransferProvider({ children }: { children: ReactNode }) {
	const { storage, crypto, files } = usePlatform();
	const { activeId, vaults, selectVault } = useVaultRegistry();
	const { isLocked, conflicts } = useVault();
	const actions = useVaultActions();
	const synced = useSyncedSettings();
	const toast = useToast();
	const { t } = useLingui();
	const [pending, setPending] = useState<PendingTransfer | null>(null);
	// `armed` once the source is locked: until then the vault open is the one the carry left.
	const carried = useRef<{ pending: PendingTransfer; carry: Carry; armed: boolean } | null>(null);
	const placing = useRef(false);
	const settledFor = useRef<string | null>(null);

	const nameOf = useCallback(
		(id: string) => {
			const i = vaults.findIndex((v) => v.id === id);
			return i < 0 ? "" : displayLabel(vaults[i]!, i);
		},
		[vaults],
	);
	const vaultCrypto = useCallback((id: string) => crypto.withVault?.(id) ?? crypto, [crypto]);

	const drop = useCallback(() => {
		carried.current = null;
		setPending(null);
	}, []);

	const start = useCallback<VaultTransferApi["start"]>(
		async ({ ids, into, keep }) => {
			const from = activeId;
			if (!from || into === from) return;
			const disk = await actions.readOpenVaultFromDisk();
			const wanted = new Set(ids);
			const entries = disk.entries.filter((e) => wanted.has(e.id));
			const records = disk.files.filter((r) => r.entryId !== undefined && wanted.has(r.entryId));
			const carry = await collectCarry(entries, records, files?.forVault(from) ?? null);
			const id = globalThis.crypto.randomUUID();
			if (!keep) {
				// An entry in a conflict is copied but never deleted: the delete would take its other
				// versions with it.
				const moving: MoveOut = {
					id,
					into,
					entries: entries.flatMap((e) => {
						const hlc = disk.stamps.get(e.id);
						return hlc && !conflicts.has(e.id) ? [{ id: e.id, hlc: formatHlc(hlc) }] : [];
					}),
				};
				const c = vaultCrypto(from);
				const earlier = await openMoveOut(await storage.getMeta(TRANSFER_OUT_KEY(from)), c);
				await storage.setMeta(TRANSFER_OUT_KEY(from), await sealMoveOut([...earlier, moving], c));
			}
			const next = { id, from, into, keep };
			const waiting = { pending: next, carry, armed: false };
			carried.current = waiting;
			setPending(next);
			try {
				await actions.switchVault(into);
			} catch (e) {
				drop();
				throw e;
			}
			waiting.armed = true;
			setPending({ ...next });
		},
		[activeId, actions, files, conflicts, storage, vaultCrypto, drop],
	);

	const cancel = useCallback(() => {
		const from = carried.current?.pending.from;
		drop();
		if (from) selectVault(from);
	}, [drop, selectVault]);

	// The target, once open: place the carry, check its disk holds every entry, then say so.
	// biome-ignore lint/correctness/useExhaustiveDependencies: pending re-runs this once the carry is armed
	useEffect(() => {
		const waiting = carried.current;
		if (!waiting?.armed || isLocked || !synced.ready || placing.current) return;
		if (activeId !== waiting.pending.into) {
			drop();
			return;
		}
		placing.current = true;
		const { pending: move, carry } = waiting;
		void (async () => {
			const into = nameOf(move.into);
			const from = nameOf(move.from);
			try {
				const placed = placeCarry(actions.readEntries(), carry);
				// The user picked these, so look-alikes come too rather than wait for a question.
				const items = [...placed.items, ...placed.heldBack.items];
				const attachments = [...placed.attachments, ...placed.heldBack.attachments];
				if (items.length || attachments.length || placed.matched.length) {
					await actions.importEntries(items, attachments, {
						ownVault: true,
						matched: placed.matched,
					});
				}
				const disk = await actions.readOpenVaultFromDisk();
				const whole =
					allLanded(disk.entries, carry.items) &&
					carry.uncarried === 0 &&
					placed.tagsLeftOver === 0;
				if (move.keep) {
					toast.show({ message: t`Copied to ${into}`, variant: "success" });
				} else if (whole) {
					const key = TRANSFER_LANDED_KEY(move.from);
					await storage.setMeta(key, [...parseLanded(await storage.getMeta(key)), move.id]);
					toast.show({ message: t`Moved to ${into}`, variant: "success" });
				} else {
					toast.show({
						message: t`Copied to ${into}. They're still in ${from} too.`,
						variant: "info",
						durationMs: 8000,
					});
				}
			} catch {
				toast.show({
					message: move.keep
						? t`These didn't copy to ${into}.`
						: t`These didn't move. They're still in ${from}.`,
					variant: "error",
				});
			} finally {
				placing.current = false;
				drop();
			}
		})();
	}, [pending, activeId, isLocked, synced.ready, actions, storage, toast, nameOf, drop, t]);

	// Any vault, once open: finish the moves out of it that landed, and forget the rest.
	useEffect(() => {
		if (isLocked) settledFor.current = null;
	}, [isLocked]);
	useEffect(() => {
		if (isLocked || !synced.ready || !activeId || settledFor.current === activeId) return;
		settledFor.current = activeId;
		const source = activeId;
		void (async () => {
			const raw = await storage.getMeta(TRANSFER_OUT_KEY(source));
			if (raw == null) return;
			const moves = await openMoveOut(raw, vaultCrypto(source));
			const landed = parseLanded(await storage.getMeta(TRANSFER_LANDED_KEY(source)));
			// With the vault holding the copy gone from this device, this is the only copy again.
			const reachable = moves.filter((m) => vaults.some((v) => v.id === m.into));
			const disk = await actions.readOpenVaultFromDisk();
			const expected = removable(reachable, landed, disk.stamps);
			if (expected.size > 0) await actions.deleteEntriesIfUnchanged(expected);
			await storage.removeMeta(TRANSFER_OUT_KEY(source));
			await storage.removeMeta(TRANSFER_LANDED_KEY(source));
		})().catch((e) => console.warn("[transfer] finishing a move here failed:", e));
	}, [activeId, isLocked, synced.ready, storage, vaultCrypto, vaults, actions]);

	const value = useMemo(() => ({ pending, start, cancel }), [pending, start, cancel]);
	return <VaultTransferContext.Provider value={value}>{children}</VaultTransferContext.Provider>;
}
