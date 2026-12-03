import { describe, expect, it } from "vitest";
import type { EntryData } from "../hooks/useVault";
import { mergeEdit, withoutEmptyObjects } from "./merge-edit";

const identity = (over: Record<string, unknown>) =>
	({ type: "identity", name: "P", ...over }) as unknown as EntryData;

describe("mergeEdit", () => {
	it("keeps a subfield the form doesn't own, one level down", () => {
		const kept = identity({ address: { city: "A", district: "D" } });
		const edited = identity({ address: { city: "B", street: undefined } });
		expect((mergeEdit(kept, edited) as unknown as Record<string, unknown>).address).toEqual({
			city: "B",
			district: "D",
		});
	});

	it("clears a subfield the form cleared", () => {
		const kept = identity({ address: { city: "A", district: "D" } });
		const edited = identity({ address: { city: undefined } });
		expect((mergeEdit(kept, edited) as unknown as Record<string, unknown>).address).toEqual({
			district: "D",
		});
	});

	it("drops an object left with nothing in it", () => {
		const kept = identity({ address: { city: "A" }, email: "a@b" });
		const edited = identity({ address: { city: undefined, street: undefined } });
		const merged = mergeEdit(kept, edited) as unknown as Record<string, unknown>;
		expect("address" in merged).toBe(false);
		expect(merged.email).toBe("a@b");
	});

	it("leaves lists and other types' objects to the top-level rule", () => {
		const breach = { leaked: true, checkedAt: 1 };
		const kept = {
			type: "login",
			name: "x",
			urls: ["a"],
			username: "u",
			password: "p",
			breach,
			tags: ["t"],
		} as unknown as EntryData;
		const edited = {
			type: "login",
			name: "y",
			urls: ["b"],
			username: "u",
			password: "p",
		} as EntryData;
		expect(mergeEdit(kept, edited)).toEqual({ ...kept, name: "y", urls: ["b"] });
	});
});

describe("withoutEmptyObjects", () => {
	it("drops a field whose object holds nothing defined", () => {
		const data = identity({
			person: { first: undefined },
			address: { city: "X", street: undefined },
		});
		expect(withoutEmptyObjects(data)).toEqual(identity({ address: { city: "X" } }));
	});
});
