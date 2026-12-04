import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchPopoutBounds } from "./popout-bounds";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const bounds = () => ({ screenX: 10, screenY: 20, outerWidth: 500, outerHeight: 600 });

describe("watchPopoutBounds (#225)", () => {
	it("reports once after opening, for the bounds the window was given", () => {
		const changed = vi.fn();
		const settled = vi.fn();
		watchPopoutBounds(bounds(), changed, settled);
		expect(changed).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(1_499);
		expect(settled).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(settled).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(10_000);
		expect(settled).toHaveBeenCalledOnce();
		expect(changed).toHaveBeenCalledOnce();
	});

	it("waits for a move or resize to stop, then reports once", () => {
		const win = bounds();
		const settled = vi.fn();
		watchPopoutBounds(win, () => {}, settled);
		vi.advanceTimersByTime(2_000);
		settled.mockClear();
		for (let i = 0; i < 6; i++) {
			win.screenX += 5;
			win.outerWidth += 3;
			vi.advanceTimersByTime(500);
		}
		expect(settled).not.toHaveBeenCalled();
		vi.advanceTimersByTime(2_000);
		expect(settled).toHaveBeenCalledOnce();
	});

	it("reports each change within a fifth of a second, before it settles", () => {
		const win = bounds();
		const changed = vi.fn();
		const settled = vi.fn();
		watchPopoutBounds(win, changed, settled);
		vi.advanceTimersByTime(2_000);
		changed.mockClear();
		win.outerWidth = 520;
		vi.advanceTimersByTime(200);
		expect(changed).toHaveBeenCalledOnce();
		win.screenY = 40;
		vi.advanceTimersByTime(200);
		expect(changed).toHaveBeenCalledTimes(2);
		settled.mockClear();
		vi.advanceTimersByTime(1_000);
		expect(changed).toHaveBeenCalledTimes(2);
		expect(settled).not.toHaveBeenCalled();
	});

	it("stops when asked", () => {
		const win = bounds();
		const changed = vi.fn();
		const settled = vi.fn();
		const stop = watchPopoutBounds(win, changed, settled);
		stop();
		changed.mockClear();
		win.screenY = 99;
		vi.advanceTimersByTime(10_000);
		expect(changed).not.toHaveBeenCalled();
		expect(settled).not.toHaveBeenCalled();
	});
});
