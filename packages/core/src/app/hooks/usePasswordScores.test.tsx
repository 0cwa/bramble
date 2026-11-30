/** @vitest-environment happy-dom */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry, LoginEntry } from "../../hooks/useVault";
import { usePasswordScores } from "./usePasswordScores";

const h = vi.hoisted(() => ({ calls: [] as string[] }));

// Long passwords score 4, short ones 1; every call is recorded.
vi.mock("../../util/password-strength", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../util/password-strength")>()),
	loadPasswordScorer: async () => (password: string) => {
		h.calls.push(password);
		return password.length >= 12 ? 4 : 1;
	},
}));

afterEach(() => {
	cleanup();
	h.calls = [];
});

const login = (id: string, password: string, over: Partial<LoginEntry> = {}): LoginEntry => ({
	id,
	type: "login",
	name: id,
	urls: [],
	username: "u",
	password,
	...over,
});

describe("usePasswordScores", () => {
	it("scores each live login's password by entry id", async () => {
		const entries: Entry[] = [login("weak", "hunter2"), login("strong", "4z8Kq-Vb2Tn-9wRx")];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(result.current.get("weak")).toBe(1);
		expect(result.current.get("strong")).toBe(4);
	});

	it("leaves out archived logins, empty passwords and other types", async () => {
		const entries: Entry[] = [
			login("live", "hunter2"),
			login("archived", "hunter2", { archivedAt: 1 }),
			login("empty", ""),
			{ id: "note", type: "note", name: "note", notes: "hunter2" },
		];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(1));
		expect([...result.current.keys()]).toEqual(["live"]);
	});

	it("scores a password shared by several logins once", async () => {
		const entries: Entry[] = [login("a", "same-pass"), login("b", "same-pass")];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(h.calls).toEqual(["same-pass"]);
	});

	// Every edit hands the list a new array; only the changed login is new.
	it("does not score an unchanged login again", async () => {
		const kept = login("kept", "hunter2");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [kept] as Entry[] },
		});
		await waitFor(() => expect(result.current.size).toBe(1));
		rerender({ entries: [kept, login("added", "4z8Kq-Vb2Tn-9wRx")] });
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(h.calls).toEqual(["hunter2", "4z8Kq-Vb2Tn-9wRx"]);
	});

	it("rescores a login whose password changed", async () => {
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [login("a", "hunter2")] as Entry[] },
		});
		await waitFor(() => expect(result.current.get("a")).toBe(1));
		rerender({ entries: [login("a", "4z8Kq-Vb2Tn-9wRx")] });
		await waitFor(() => expect(result.current.get("a")).toBe(4));
	});

	it("drops a login that is gone", async () => {
		const kept = login("kept", "hunter2");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [kept, login("gone", "hunter2")] as Entry[] },
		});
		await waitFor(() => expect(result.current.size).toBe(2));
		rerender({ entries: [kept] });
		await waitFor(() => expect(result.current.has("gone")).toBe(false));
	});

	it("gets through a large vault", async () => {
		const entries: Entry[] = Array.from({ length: 500 }, (_, i) => login(`e${i}`, `pw-${i}`));
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(500));
	});
});
