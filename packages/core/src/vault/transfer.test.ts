import { describe, expect, it } from "vitest";
import type { EntryData } from "../hooks/useVault";
import type { Hlc } from "../sync/hlc";
import {
	allLanded,
	type MoveOut,
	openMoveOut,
	parseLanded,
	removable,
	sealMoveOut,
	TRANSFER_LANDED_KEY,
	TRANSFER_OUT_KEY,
} from "./transfer";

// A stand-in for the vault key: reversible, and not the plaintext.
const crypto = {
	encryptWithVek: async (plaintext: string) => ({
		iv: "iv",
		ciphertext: [...plaintext].reverse().join(""),
	}),
	decryptWithVek: async (_iv: string, ciphertext: string) => [...ciphertext].reverse().join(""),
};

const at = (wall: number, node = "here"): Hlc => ({ wall, counter: 0, node });
const login = (name: string, extra: Partial<EntryData> = {}): EntryData =>
	({ type: "login", name, urls: [], username: "u", password: "p", ...extra }) as EntryData;

const move: MoveOut = {
	id: "m1",
	into: "family",
	entries: [
		{ id: "a", hlc: "1:0:here" },
		{ id: "b", hlc: "2:0:here" },
	],
};

describe("the sealed list of what is moving out", () => {
	it("opens to what was sealed", async () => {
		const sealed = await sealMoveOut([move], crypto);
		expect(sealed.ciphertext).not.toContain('"family"');
		expect(await openMoveOut(sealed, crypto)).toEqual([move]);
	});

	it("opens to nothing when it isn't one", async () => {
		expect(await openMoveOut(undefined, crypto)).toEqual([]);
		expect(await openMoveOut({ iv: "iv" }, crypto)).toEqual([]);
		expect(await openMoveOut({ iv: "iv", ciphertext: "}{" }, crypto)).toEqual([]);
		const wrongShape = await crypto.encryptWithVek(JSON.stringify({ moves: [{ id: 1 }] }));
		expect(await openMoveOut(wrongShape, crypto)).toEqual([]);
	});

	it("says so when the key won't open it, rather than reading as nothing", async () => {
		const sealed = await sealMoveOut([move], crypto);
		const failing = {
			decryptWithVek: async () => {
				throw new Error("offscreen timed out");
			},
		};
		expect(await openMoveOut(sealed, failing)).toBeNull();
	});

	it("is kept per source vault", () => {
		expect(TRANSFER_OUT_KEY("v1")).toBe("transfer.out:v1");
		expect(TRANSFER_LANDED_KEY("v1")).toBe("transfer.landed:v1");
	});
});

describe("parseLanded", () => {
	it("keeps the move ids, and drops anything else", () => {
		expect(parseLanded(["m1", 2, "m2"])).toEqual(["m1", "m2"]);
		expect(parseLanded("m1")).toEqual([]);
		expect(parseLanded(undefined)).toEqual([]);
	});
});

describe("allLanded", () => {
	it("is true once the other vault holds every carried entry", () => {
		const carried = [login("Netflix"), login("Wi-Fi")];
		const onDisk = [login("Bank"), login("Wi-Fi", { tags: ["home"] }), login("Netflix")];
		expect(allLanded(onDisk, carried)).toBe(true);
	});

	it("is false when one is missing or different", () => {
		const carried = [login("Netflix"), login("Wi-Fi")];
		expect(allLanded([login("Netflix")], carried)).toBe(false);
		expect(allLanded([login("Netflix"), login("Wi-Fi", { password: "new" })], carried)).toBe(false);
	});
});

describe("removable", () => {
	const stamps = new Map<string, Hlc>([
		["a", at(1)],
		["b", at(2)],
	]);

	it("removes what moved, at the stamp it moved at", () => {
		expect(removable([move], ["m1"], stamps)).toEqual(
			new Map([
				["a", "1:0:here"],
				["b", "2:0:here"],
			]),
		);
	});

	it("keeps an entry edited since it was copied", () => {
		const edited = new Map(stamps).set("b", at(9, "phone"));
		expect([...removable([move], ["m1"], edited).keys()]).toEqual(["a"]);
	});

	it("keeps everything from a move that never landed", () => {
		expect(removable([move], [], stamps).size).toBe(0);
		expect(removable([move], ["other"], stamps).size).toBe(0);
	});

	it("skips an entry already gone", () => {
		const gone = new Map(stamps);
		gone.delete("a");
		expect([...removable([move], ["m1"], gone).keys()]).toEqual(["b"]);
	});
});
