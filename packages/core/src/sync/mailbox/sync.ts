// The mailbox sync engine (docs/mailbox-service.md, "Clients"): one round of activating,
// collecting, healing, posting, compacting and reconciling. A platform calls sync() on unlock, on
// a local change and on a timer; calls made while a round runs share it.

import { type TransportRefusal, transportRefusal } from "../../adapters/http";
import { activeSigKeys, type RosterPayload } from "../roster";
import { MailboxApiError } from "./api";
import type { MailboxContext } from "./context";
import { syncWants, uploadWanted } from "./files";
import { ensureAccount, ensureActive, pruneMembers, reconcileMembers, switchOff } from "./members";
import { drainInbox } from "./receive";
import {
	answerRequests,
	compact,
	type PostOutcome,
	postChanges,
	refusal,
	requestSnapshot,
	rosterRecipients,
} from "./send";
import { forgetStrangers, type MailboxState, type MailboxStateStore, retryRefused } from "./state";

export type MailboxStatus =
	| "synced"
	| "waiting"
	| "retry"
	| "collect_only"
	| "quota_exceeded"
	| "account_required"
	| "account_unknown"
	| "token_required"
	| TransportRefusal;

/** Activation, where a hosted mailbox that can't be created yet says why instead of failing. */
async function activate(
	ctx: MailboxContext,
	state: MailboxState,
	roster: RosterPayload,
	waiting: string[] = [],
): Promise<"active" | "waiting" | "account_required" | "account_unknown"> {
	try {
		return await ensureActive(ctx, state, roster, waiting);
	} catch (err) {
		if (
			err instanceof MailboxApiError &&
			(err.code === "account_required" || err.code === "account_unknown")
		) {
			return err.code;
		}
		throw err;
	}
}

/** Queue a snapshot for each of `members`, and forget when this device last asked or answered:
 * a server that lost its data lost those exchanges too. */
function resendAll(state: MailboxState, members: string[]): void {
	for (const key of members) state.toAnswer[key] ??= null;
	state.requested = {};
	state.answered = {};
}

export interface MailboxSync {
	sync(): Promise<MailboxStatus>;
	switchOff(): Promise<void>;
}

export function mailboxSync(
	deps: Omit<MailboxContext, "now" | "random"> & {
		state: MailboxStateStore;
		now?: () => number;
		random?: (n: number) => Uint8Array;
	},
): MailboxSync {
	const { state: store, ...rest } = deps;
	const ctx: MailboxContext = {
		...rest,
		now: deps.now ?? Date.now,
		random: deps.random ?? ((n) => crypto.getRandomValues(new Uint8Array(n))),
	};
	let running: Promise<MailboxStatus> | null = null;

	async function round(state: MailboxState): Promise<MailboxStatus> {
		let local = await ctx.vault.readLocal();
		const joined = await activate(ctx, state, local.roster, local.waiting);
		if (joined !== "active") return joined;
		// A new number the service refuses leaves the mailbox on its old account: this round still runs.
		const account = await ensureAccount(ctx, state);

		// Under collect-only or a full quota nothing can be posted, but collecting goes on.
		let refused: PostOutcome | null = null;
		const posting = async (post: () => Promise<void>) => {
			if (refused) return;
			try {
				await post();
			} catch (err) {
				refused = refusal(err);
				if (!refused) throw err;
			}
		};

		if (state.catchUp) {
			await posting(async () => {
				await requestSnapshot(ctx, state, null, local.roster);
				state.catchUp = false;
			});
		}
		const drain = await drainInbox(ctx, state);
		if (drain.deactivated) {
			// Removed, an old deactivation replayed, or a server that lost its data: activate again
			// and finish next round. What this device posted may never have been delivered, and
			// nobody can tell, so it sends every member a snapshot, once.
			await activate(ctx, state, local.roster, local.waiting);
			resendAll(state, rosterRecipients(ctx, local.roster));
			return "retry";
		}
		if (drain.interrupted) return "retry";

		local = await ctx.vault.readLocal();
		forgetStrangers(state, activeSigKeys(local.roster));
		retryRefused(state, activeSigKeys(local.roster));
		for (const sender of [...state.gaps]) {
			await posting(async () => {
				await requestSnapshot(ctx, state, sender, local.roster);
				state.gaps = state.gaps.filter((g) => g !== sender);
			});
		}
		// A device revoked in what was just merged leaves before this round sends anything.
		if (drain.held === 0) await pruneMembers(ctx, state, local.roster, local.waiting);
		await posting(() => answerRequests(ctx, state, local));
		await uploadWanted(ctx, drain.wanted, local.roster);
		const posted = refused ?? (await postChanges(ctx, state, local));
		await store.save(state);
		await posting(() => compact(ctx, state, local));
		// Fetching always runs; the wants update is a post a collect-only or full mailbox refuses.
		await syncWants(ctx, state, local.entries, posting);

		// After a full merge, so a roster entry that rode a delta is known before membership is judged.
		const clean = drain.held === 0 && (posted === "posted" || posted === "nothing");
		if (clean && !refused) await reconcileMembers(ctx, state, local.roster, local.waiting);
		const outcome = refused ?? posted;
		if (account === "unknown") return "account_unknown";
		if (account === "full") return "quota_exceeded";
		return outcome === "collect_only" || outcome === "quota_exceeded" ? outcome : "synced";
	}

	async function run(): Promise<MailboxStatus> {
		const state = await store.load();
		try {
			return await round(state);
		} catch (err) {
			// Your own server wants an access token this group doesn't send: say so, not "can't reach".
			if (err instanceof MailboxApiError && err.code === "token_required") return "token_required";
			const refusal = transportRefusal(err);
			if (refusal) return refusal;
			console.warn("[mailbox] sync stopped; the next one retries:", err);
			return "retry";
		} finally {
			await store.save(state);
		}
	}

	return {
		sync() {
			running ??= run().finally(() => {
				running = null;
			});
			return running;
		},
		async switchOff() {
			const state = await store.load();
			await switchOff(ctx, state);
			await store.save(state);
		},
	};
}
