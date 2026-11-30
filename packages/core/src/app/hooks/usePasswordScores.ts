import { useEffect, useState } from "react";
import type { Entry, LoginEntry } from "../../hooks/useVault";
import { loadPasswordScorer, type StrengthScore } from "../../util/password-strength";

/**
 * Scores by entry object. An edit makes a new object, so it is scored again, and a lock drops the
 * entries and these with them: no password is held here that the vault isn't holding already.
 */
const scored = new WeakMap<LoginEntry, StrengthScore>();

/** How long scoring may hold the page before it yields: about half a frame. */
const SLICE_MS = 8;

const NONE: ReadonlyMap<string, StrengthScore> = new Map();

function scoreable(e: Entry): e is LoginEntry {
	return e.type === "login" && e.password.length > 0 && e.archivedAt === undefined;
}

function sameScores(a: ReadonlyMap<string, StrengthScore>, b: ReadonlyMap<string, StrengthScore>) {
	if (a.size !== b.size) return false;
	for (const [id, score] of a) if (b.get(id) !== score) return false;
	return true;
}

const yieldToPage = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * zxcvbn scores of the live logins' passwords, by entry id. A thousand logins take a second or
 * more to score, so it runs in slices that let the page breathe, and the result arrives whole once
 * they are done. Until then the previous scores stand.
 */
export function usePasswordScores(entries: readonly Entry[]): ReadonlyMap<string, StrengthScore> {
	const [scores, setScores] = useState(NONE);

	useEffect(() => {
		let cancelled = false;
		const known = new Map<string, StrengthScore>();
		const todo: LoginEntry[] = [];
		for (const e of entries) {
			if (!scoreable(e)) continue;
			const score = scored.get(e);
			if (score === undefined) todo.push(e);
			else known.set(e.id, score);
		}
		const publish = () => setScores((prev) => (sameScores(prev, known) ? prev : known));
		if (todo.length === 0) {
			publish();
			return;
		}
		void (async () => {
			const score = await loadPasswordScorer();
			// Several logins sharing a password are scored once.
			const byPassword = new Map<string, StrengthScore>();
			let sliceStart = performance.now();
			for (const e of todo) {
				if (cancelled) return;
				let s = byPassword.get(e.password);
				if (s === undefined) {
					s = score(e.password);
					byPassword.set(e.password, s);
				}
				scored.set(e, s);
				known.set(e.id, s);
				if (performance.now() - sliceStart > SLICE_MS) {
					await yieldToPage();
					sliceStart = performance.now();
				}
			}
			if (!cancelled) publish();
		})().catch(() => {
			// The estimator failed to load: the list shows no strength, as before it had any.
		});
		return () => {
			cancelled = true;
		};
	}, [entries]);

	return scores;
}
