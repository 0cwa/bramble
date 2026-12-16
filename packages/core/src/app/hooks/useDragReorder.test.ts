import { describe, expect, it } from "vitest";
import { dropIndex, PUSH_PX, shiftOf } from "./useDragReorder";

// Three rows: a short one, a tall one (recovery codes), a short one.
const rows = [
	{ top: 0, bottom: 100 },
	{ top: 100, bottom: 400 },
	{ top: 400, bottom: 500 },
];

describe("dropIndex", () => {
	it("passes a tall row once pushed a little into it, not halfway", () => {
		expect(dropIndex(rows, 0, PUSH_PX - 1)).toBe(0);
		expect(dropIndex(rows, 0, PUSH_PX + 1)).toBe(1);
		expect(dropIndex(rows, 2, -(PUSH_PX - 1))).toBe(2);
		expect(dropIndex(rows, 2, -(PUSH_PX + 1))).toBe(1);
	});

	it("passes every row it has pushed into, in either direction", () => {
		expect(dropIndex(rows, 0, 300 + PUSH_PX + 1)).toBe(2);
		expect(dropIndex(rows, 2, -(400 - PUSH_PX + 1))).toBe(0);
	});

	it("needs only half of a row shorter than the push", () => {
		const small = [
			{ top: 0, bottom: 100 },
			{ top: 100, bottom: 120 },
		];
		expect(dropIndex(small, 0, 11)).toBe(1);
	});

	it("stays put for no move, or past the ends", () => {
		expect(dropIndex(rows, 1, 0)).toBe(1);
		expect(dropIndex(rows, 0, -500)).toBe(0);
		expect(dropIndex(rows, 2, 500)).toBe(2);
	});
});

describe("shiftOf", () => {
	it("moves the rows passed going down up, and those passed going up down", () => {
		expect([0, 1, 2].map((i) => shiftOf(i, 0, 2, 100))).toEqual([0, -100, -100]);
		expect([0, 1, 2].map((i) => shiftOf(i, 2, 0, 100))).toEqual([100, 100, 0]);
		expect([0, 1, 2].map((i) => shiftOf(i, 1, 1, 300))).toEqual([0, 0, 0]);
	});
});
