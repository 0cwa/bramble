import { describe, expect, it } from "vitest";
import { markMetrics } from "./mark";

describe("markMetrics", () => {
	it("grows the icon with the field, between 16 and 28px", () => {
		expect(markMetrics(18).glyph).toBe(16);
		expect(markMetrics(40).glyph).toBe(23);
		expect(markMetrics(48).glyph).toBe(28);
		expect(markMetrics(80).glyph).toBe(28);
	});

	it("keeps the same space beside the icon as above and below it", () => {
		for (const height of [32, 40, 48, 64]) {
			const { glyph, button, inset } = markMetrics(height);
			const beside = inset + (button - glyph) / 2;
			expect(Math.abs(beside - (height - glyph) / 2)).toBeLessThanOrEqual(0.5);
		}
	});

	it("keeps the click area at least 24px on any field", () => {
		for (let height = 12; height <= 80; height++) {
			expect(markMetrics(height).button).toBeGreaterThanOrEqual(24);
		}
	});

	it("never pushes the button past the field's edge on a small field", () => {
		expect(markMetrics(14).inset).toBe(2);
	});
});
