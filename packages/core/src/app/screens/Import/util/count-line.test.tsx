import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type { ImportResult } from "../../../../import";
import { countLine } from "./count-line";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const result = (byType: ImportResult["byType"]): ImportResult => ({
	imported: [],
	byType,
	skipped: 0,
	warnings: [],
});

describe("countLine", () => {
	it("counts identities as people write them", () => {
		expect(countLine(result({ login: 3, identity: 2 }))).toBe("3 Logins · 2 Identities");
		expect(countLine(result({ identity: 1 }))).toBe("1 Identity");
	});
});
