import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type { Entry } from "../../hooks/useVault";
import { getEntryMode, isKnownEntryType, modeList } from ".";
import { unknownMode } from "./unknown";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

describe("an entry of a type this build doesn't know", () => {
	it("projects without reading its fields", () => {
		const entry = { id: "1", type: "identity", name: "Personal" } as unknown as Entry;
		const mode = getEntryMode(entry.type);
		expect(mode).toBe(unknownMode);
		const row = mode.row(entry);
		expect(row.secondary).toBe("Update Bramble to open this");
		expect(row.copyItems).toEqual([]);
		expect(mode.searchText(entry)).toBe("");
		expect(mode.readOnly).toBe(true);
	});

	it("is never offered in the add menu", () => {
		expect(modeList).not.toContain(unknownMode);
	});

	it("can't seed a form", () => {
		expect(() => unknownMode.emptyForm({})).toThrow();
	});
});

describe("known types", () => {
	it("still resolve to their own modes", () => {
		for (const t of ["login", "card", "note", "ssh-key"]) expect(getEntryMode(t).type).toBe(t);
	});

	it("are told apart from unknown ones", () => {
		expect(isKnownEntryType("card")).toBe(true);
		expect(isKnownEntryType("identity")).toBe(false);
		expect(isKnownEntryType("unlock-key")).toBe(false);
	});
});
