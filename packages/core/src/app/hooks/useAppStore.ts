import { useCallback, useEffect, useRef } from "react";
import { fetchTransport } from "../../adapters/http";
import { useCan, usePlatform } from "../../context/PlatformContext";
import { usePrefs } from "../../hooks/usePrefs";
import { type AppStoreDeps, deliver, deliverUnfinished } from "../../sync/mailbox/app-store";

/**
 * What the App Store flow runs on, for this vault (docs/mailbox-app-store.md): StoreKit, billing
 * over the platform's transport, and the vault's account number, which a new account updates at
 * once rather than when the prefs next render. Null where the App Store isn't offered.
 */
export function useAppStoreDeps(): (() => AppStoreDeps) | null {
	const { shell, http } = usePlatform();
	const { prefs, update } = usePrefs();
	const offered = useCan("mailboxAppStore") && !!shell.appStore;
	const number = useRef(prefs.mailboxAccount);
	number.current = prefs.mailboxAccount;
	const make = useCallback((): AppStoreDeps => {
		const store = shell.appStore;
		if (!store) throw new Error("no App Store here");
		let held = number.current ?? null;
		return {
			store,
			http: http ?? fetchTransport,
			number: () => held,
			saveNumber: async (next) => {
				held = next;
				await update("mailboxAccount", next);
			},
		};
	}, [shell, http, update]);
	return offered ? make : null;
}

/**
 * Hands billing every transaction StoreKit holds unfinished, once the vault is open, and each new
 * one as it arrives: a renewal, an approval that came later, a purchase from another device. One
 * that billing has credited refreshes the mailbox's account; one that fails waits for next time.
 */
export function useAppStoreTransactions(): void {
	const make = useAppStoreDeps();
	const { loaded } = usePrefs();
	const { shell } = usePlatform();
	useEffect(() => {
		if (!make || !loaded) return;
		let live = true;
		const credited = () => {
			if (live) void shell.mailboxSyncNow?.().catch(() => {});
		};
		void deliverUnfinished(make())
			.then((any) => any && credited())
			.catch(() => {});
		const stop = make().store.onTransaction((tx) => {
			void deliver(make(), tx)
				.then((r) => r.result === "credited" && credited())
				.catch(() => {});
		});
		return () => {
			live = false;
			stop();
		};
	}, [make, loaded, shell]);
}
