import { useLingui } from "@lingui/react/macro";
import { ChevronRight, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { usePlatform } from "../../context/PlatformContext";
import { useVaultRegistry } from "../../hooks/useVaultRegistry";
import { SYNC_LAST_SYNCED_KEY } from "../../sync";
import { syncKeyFor } from "../../sync/sync-keys";
import { formatAgo } from "../../util/format-date";
import { type VaultSyncSummary, vaultSyncSummary } from "../../vault/sync-summary";
import { parseVaultColor, vaultColorClass } from "../../vault/vault-colors";
import { displayLabel } from "../../vault/vault-registry";
import { Button } from "./ui/button";

/** Up-to-two-letter avatar initials for a vault label. */
export function initials(label: string): string {
	const words = label.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return "V";
	if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
	return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** A vault's avatar colours: its own, or the app's accent for one with none. */
export function avatarClass(color: string | undefined): string {
	if (!parseVaultColor(color)) return "bg-primary/10 text-primary";
	const c = vaultColorClass(color);
	return `${c.soft} ${c.text}`;
}

/** Each vault's sync, read from what the device keeps outside the vault, so a locked one has it. */
function useSyncSummaries(ids: readonly string[]): ReadonlyMap<string, VaultSyncSummary> {
	const { storage } = usePlatform();
	const [summaries, setSummaries] = useState<ReadonlyMap<string, VaultSyncSummary>>(new Map());
	const key = ids.join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: key stands for ids, a fresh array each render
	useEffect(() => {
		let live = true;
		const read = (k: string) => storage.getMeta(k).catch(() => undefined);
		void Promise.all(
			ids.map(
				async (id): Promise<[string, VaultSyncSummary]> => [
					id,
					vaultSyncSummary(
						await read(syncKeyFor("sync.group", id)),
						await read(syncKeyFor(SYNC_LAST_SYNCED_KEY, id)),
					),
				],
			),
		).then((pairs) => {
			if (live) setSummaries(new Map(pairs));
		});
		return () => {
			live = false;
		};
	}, [storage, key]);
	return summaries;
}

/**
 * The vault rows, shared by the launch-time picker and the import screen so a user choosing
 * where a credential transfer lands sees the same list they know from unlocking.
 */
export function VaultChoiceList({
	onSelect,
	deleting = false,
	exclude,
	disabled = false,
}: {
	onSelect: (id: string, label: string) => void;
	/** Rows pick a vault to delete rather than to open (the picker's "Delete a vault"). */
	deleting?: boolean;
	/** A vault left off the list: the open one, when choosing where entries go. */
	exclude?: string;
	disabled?: boolean;
}) {
	const { vaults } = useVaultRegistry();
	const { t } = useLingui();
	const summaries = useSyncSummaries(vaults.map((v) => v.id));
	const describe = (s: VaultSyncSummary | undefined): string => {
		if (!s) return "\u00a0";
		if (s.kind === "local") return t`This device only`;
		const parts = [s.devices === undefined ? t`Synced` : t`Synced · ${s.devices} devices`];
		if (s.at !== undefined) parts.push(formatAgo(s.at));
		return parts.join(" · ");
	};

	return (
		<div className="space-y-3">
			{vaults.map((v, i) => {
				if (v.id === exclude) return null;
				const label = displayLabel(v, i);
				return (
					<Button
						key={v.id}
						variant="secondary"
						size="none"
						fullWidth
						data-testid="vault-row"
						disabled={disabled}
						onClick={() => onSelect(v.id, label)}
						aria-label={deleting ? t`Delete ${label}` : undefined}
						className="group flex gap-3 rounded-xl border-border/60 bg-card/50 backdrop-blur-sm p-4 text-left hover:bg-primary/5 active:scale-[0.99]"
					>
						<span
							className={`flex-none w-11 h-11 rounded-full text-sm font-medium flex items-center justify-center ${avatarClass(v.color)}`}
						>
							{initials(label)}
						</span>
						<span className="flex-1 min-w-0">
							<span className="block text-sm text-foreground truncate">{label}</span>
							<span className="block text-xs text-muted-foreground">
								{describe(summaries.get(v.id))}
							</span>
						</span>
						{deleting ? (
							<Trash2 className="flex-none w-4 h-4 text-destructive" />
						) : (
							<ChevronRight className="flex-none w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
						)}
					</Button>
				);
			})}
		</div>
	);
}
