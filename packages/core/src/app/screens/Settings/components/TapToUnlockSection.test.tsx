/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Platform, PlatformProvider } from "../../../../context/PlatformContext";
import type { CapabilityKey } from "../../../../flags";
import { TapToUnlockSection } from "./TapToUnlockSection";

// Capability overrides for one test. No target has platform keys off and security keys on until
// the desktop's native path ships, so that combination is set here rather than borrowed.
const caps = vi.hoisted(() => ({ over: {} as Partial<Record<string, boolean>> }));
vi.mock("../../../../context/PlatformContext", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../../../context/PlatformContext")>();
	return {
		...actual,
		useCan: (cap: CapabilityKey) => {
			const real = actual.useCan(cap);
			return caps.over[cap] ?? real;
		},
	};
});

const registerWebauthnKey = vi.fn(async () => {});
let keys: {
	slotIdB64: string;
	label: string;
	addedAt: number;
	kind: string;
	synced: boolean;
	heldByBramble?: true;
	uv?: boolean;
}[] = [];

vi.mock("../../../../hooks/useVault", () => ({
	useVault: () => ({ webauthnKeys: keys, registerWebauthnKey, revokeWebauthnKey: vi.fn() }),
}));
vi.mock("../../../../hooks/usePrefs", () => ({
	usePrefs: () => ({ prefs: { biometricAutoPrompt: false }, update: vi.fn() }),
}));
vi.mock("../../../../hooks/useVaultRegistry", () => ({
	useVaultRegistry: () => ({
		vaults: [{ id: "v1", label: "Personal", number: 1 }],
		activeId: "v1",
	}),
}));
vi.mock("../../../../util/device-label", () => ({ browserName: () => "Firefox" }));
vi.mock("../../../hooks/useWebauthnHandoff", () => ({
	useWebauthnHandoff: () => ({ mustHandOff: false, handOff: vi.fn() }),
}));

afterEach(() => {
	cleanup();
	keys = [];
	caps.over = {};
	registerWebauthnKey.mockClear();
});

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

async function mount() {
	const platform = { target: "chromium" } as unknown as Platform;
	await act(async () => {
		render(
			<I18nProvider i18n={i18n}>
				<PlatformProvider platform={platform}>
					<TapToUnlockSection />
				</PlatformProvider>
			</I18nProvider>,
		);
	});
}

describe("TapToUnlockSection, a key Bramble Desktop holds", () => {
	it("says where it lives instead of claiming every device", async () => {
		keys = [
			{
				slotIdB64: "AA==",
				label: "Touch ID",
				addedAt: 1,
				kind: "platform",
				synced: true,
				heldByBramble: true,
			},
		];
		await mount();
		expect(screen.getByText("in Bramble Desktop")).toBeTruthy();
		expect(screen.queryByText("all your devices")).toBeNull();
	});

	it("drops where it lives while asking to remove it, so the name and buttons fit one line", async () => {
		keys = [
			{
				slotIdB64: "AA==",
				label: "Touch ID",
				addedAt: 1,
				kind: "platform",
				synced: true,
				heldByBramble: true,
			},
		];
		await mount();
		fireEvent.click(screen.getByRole("button", { name: "Remove Touch ID" }));
		expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
		expect(screen.queryByText("in Bramble Desktop")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.getByText("in Bramble Desktop")).toBeTruthy();
	});
});

describe("TapToUnlockSection, naming a new key", () => {
	it("names a Touch ID key after this browser and vault when left blank", async () => {
		await mount();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Add" }));
		});
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "This device" }));
		});
		expect(registerWebauthnKey).toHaveBeenCalledWith("Firefox · Personal", "platform");
	});
});

describe("TapToUnlockSection, where only security keys can be added", () => {
	it("offers only Security key where platform keys are off", async () => {
		caps.over = { platformKeys: false, securityKeys: true };
		await mount();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Add" }));
		});
		expect(screen.queryByRole("button", { name: "This device" })).toBeNull();
		expect(screen.getByRole("button", { name: "Security key" })).toBeTruthy();
		expect(
			screen.getByText("Use a security key like a YubiKey instead of typing your master password."),
		).toBeTruthy();
		expect(screen.queryByText(/Registering with this device/)).toBeNull();
	});
});

describe("TapToUnlockSection, a key that skips its PIN", () => {
	it("says when a key does not use its PIN", async () => {
		keys = [
			{
				slotIdB64: "AA==",
				label: "YubiKey",
				addedAt: 1,
				kind: "securityKey",
				synced: false,
				uv: false,
			},
		];
		await mount();
		expect(screen.getByText("PIN not used. Add this key again to use its PIN.")).toBeTruthy();
	});

	it("says nothing about a key that uses its PIN", async () => {
		keys = [
			{
				slotIdB64: "AA==",
				label: "YubiKey",
				addedAt: 1,
				kind: "securityKey",
				synced: false,
				uv: true,
			},
		];
		await mount();
		expect(screen.queryByText(/PIN not used/)).toBeNull();
	});
});
