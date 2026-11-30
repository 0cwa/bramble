import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type { Entry } from "../../hooks/useVault";
import { noteMode } from "./note";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const row = (notes?: string) =>
	noteMode.row({ id: "n1", type: "note", name: "Home", notes } as unknown as Entry);

describe("secure note row", () => {
	it("shows the first line of text without markdown", () => {
		expect(row("\n# Wifi **guest**\n- [ ] x").secondary).toBe("Wifi guest");
	});

	it("falls back to the type when the note is empty", () => {
		expect(row("").secondary).toBe("Secure note");
		expect(row("---\n").secondary).toBe("Secure note");
	});
});
