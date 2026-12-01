import { describe, expect, it } from "vitest";
import { nextFreeColor, parseVaultColor, VAULT_COLORS, vaultColorClass } from "./vault-colors";

describe("parseVaultColor", () => {
	it("accepts every colour key", () => {
		for (const c of VAULT_COLORS) expect(parseVaultColor(c)).toBe(c);
	});

	it("reads anything else as no colour", () => {
		for (const raw of ["pink", "", 3, null, undefined, { c: "sky" }]) {
			expect(parseVaultColor(raw)).toBeUndefined();
		}
	});
});

describe("nextFreeColor", () => {
	it("takes the first colour no other vault uses", () => {
		expect(nextFreeColor(["berry", "leaf"])).toBe("sky");
	});

	it("ignores vaults without a colour and unknown values", () => {
		expect(nextFreeColor([undefined, "pink", "berry"])).toBe("leaf");
	});

	it("starts over once every colour is taken", () => {
		expect(nextFreeColor([...VAULT_COLORS])).toBe("berry");
	});
});

describe("vaultColorClass", () => {
	it("gives each colour its own classes", () => {
		const texts = new Set(VAULT_COLORS.map((c) => vaultColorClass(c).text));
		expect(texts.size).toBe(VAULT_COLORS.length);
	});

	it("falls back to the plain look for no colour", () => {
		expect(vaultColorClass(undefined).text).toBe("text-foreground");
		expect(vaultColorClass("pink").text).toBe("text-foreground");
	});
});
