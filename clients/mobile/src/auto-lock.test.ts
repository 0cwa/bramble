// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Drive the auto-lock lifecycle wiring by hand: capture the Capacitor App listeners
// and the adapter calls so we can replay the exact background→foreground sequence a
// native file picker causes, and assert whether the vault locks.
const { handlers, isLocked, getMeta, lockForLifecycle } = vi.hoisted(() => ({
	handlers: {} as Record<string, (arg?: unknown) => void>,
	isLocked: vi.fn(),
	getMeta: vi.fn(),
	lockForLifecycle: vi.fn(),
}));

vi.mock("@capacitor/app", () => ({
	App: {
		addListener: (event: string, cb: (arg?: unknown) => void) => {
			handlers[event] = cb;
			return Promise.resolve({
				remove: () => {
					delete handlers[event];
				},
			});
		},
	},
}));
vi.mock("./adapters/crypto", () => ({ mobileCrypto: { isLocked } }));
vi.mock("./adapters/storage", () => ({ mobileStorage: { getMeta } }));
vi.mock("./adapters/vault-session", () => ({ lockForLifecycle }));
vi.mock("@core/hooks/usePrefs", () => ({
	DEFAULT_AUTOLOCK_MINUTES: 15,
	PREF_AUTOLOCK_MINUTES: "pref.autoLockMinutes",
}));

import { armFilePickGrace, keepUnlockedOnce, startAutoLock } from "./auto-lock";

// Let the fire-and-forget maybeLock() chain (two awaited promises) settle.
const flush = () => new Promise((r) => setTimeout(r, 0));

const cleanups: Array<() => void> = [];

beforeEach(() => {
	isLocked.mockResolvedValue(false);
	getMeta.mockResolvedValue(-1); // "Immediately"
	lockForLifecycle.mockResolvedValue(undefined);
});

afterEach(() => {
	for (const c of cleanups.splice(0)) c();
	vi.clearAllMocks();
});

describe("auto-lock lifecycle under 'Immediately'", () => {
	it("locks the moment the app leaves the foreground (the pre-fix behavior)", async () => {
		cleanups.push(startAutoLock());
		handlers.appStateChange?.({ isActive: false });
		await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledTimes(1));
		// Leaving the app is not done with it: the unlock returns to the screen it left.
		expect(lockForLifecycle).toHaveBeenCalledWith("away");
	});

	it("reports the return backstop as leaving the app too", async () => {
		cleanups.push(startAutoLock());
		handlers.resume?.();
		await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledWith("away"));
	});

	// The reported bug: opening a file picker backgrounds the app, which locked the vault
	// mid-import. Arming the grace must carry the session across that leave→return cycle.
	it("does not lock across a file-pick leave/return, then locks normally afterward", async () => {
		cleanups.push(startAutoLock());

		armFilePickGrace();
		handlers.appStateChange?.({ isActive: false }); // OS picker opens → app backgrounds
		await flush();
		expect(lockForLifecycle).not.toHaveBeenCalled();

		handlers.resume?.(); // user returns with the chosen file
		await flush();
		expect(lockForLifecycle).not.toHaveBeenCalled();

		// Grace is consumed: the next real background locks as usual.
		handlers.appStateChange?.({ isActive: false });
		await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledTimes(1));
	});

	// Issue #80: the camera permission prompt for a QR scan trips the same trap, but each
	// platform arrives by a different event, so both sequences are pinned here.
	describe("camera permission prompt", () => {
		// Android's permission dialog pauses the activity without stopping it, so Capacitor
		// never fires appStateChange(false) (that hangs off onStop). The lock came from the
		// resume backstop alone.
		it("does not lock on the Android resume-only sequence", async () => {
			cleanups.push(startAutoLock());

			armFilePickGrace();
			handlers.resume?.(); // permission answered, activity resumes
			await flush();
			expect(lockForLifecycle).not.toHaveBeenCalled();

			handlers.appStateChange?.({ isActive: false });
			await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledTimes(1));
		});

		// iOS fires appStateChange(false) on willResignActive for the system alert, and no
		// resume (the app never entered the background), so the grace is left to expire.
		it("does not lock on the iOS resign-active-only sequence", async () => {
			cleanups.push(startAutoLock());

			armFilePickGrace();
			handlers.appStateChange?.({ isActive: false }); // alert appears
			await flush();
			expect(lockForLifecycle).not.toHaveBeenCalled();
		});
	});
});

// Idle with the app on screen is the same as anywhere else: the unlock opens the list.
// Issue #283: adding a device means carrying its code to another app, which locked the vault and
// ended the invite.
describe("a pairing code carried to another app", () => {
	it("keeps the vault unlocked through one trip out and back, then locks as usual", async () => {
		cleanups.push(startAutoLock());
		keepUnlockedOnce(Date.now() + 180_000);

		handlers.appStateChange?.({ isActive: false });
		await flush();
		handlers.resume?.();
		await flush();
		expect(lockForLifecycle).not.toHaveBeenCalled();

		handlers.appStateChange?.({ isActive: false });
		await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledTimes(1));
	});

	it("locks on leaving once the invite has closed", async () => {
		cleanups.push(startAutoLock());
		keepUnlockedOnce(Date.now() + 180_000);
		keepUnlockedOnce(0);

		handlers.appStateChange?.({ isActive: false });
		await vi.waitFor(() => expect(lockForLifecycle).toHaveBeenCalledTimes(1));
	});

	it("isn't cut short by a share sheet's shorter hold", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			cleanups.push(startAutoLock());
			keepUnlockedOnce(Date.now() + 180_000);
			armFilePickGrace(); // two minutes

			vi.setSystemTime(Date.now() + 150_000);
			handlers.appStateChange?.({ isActive: false });
			await flush();
			expect(lockForLifecycle).not.toHaveBeenCalled();
		} finally {
			keepUnlockedOnce(0);
			vi.useRealTimers();
		}
	});
});

describe("auto-lock after idling in the app", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("reports the lock as idle", async () => {
		vi.useFakeTimers();
		getMeta.mockResolvedValue(1);
		cleanups.push(startAutoLock());
		document.dispatchEvent(new Event("pointerdown"));
		await vi.advanceTimersByTimeAsync(45_000);
		expect(lockForLifecycle).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(15_000);
		expect(lockForLifecycle).toHaveBeenCalledExactlyOnceWith("idle");
	});
});
