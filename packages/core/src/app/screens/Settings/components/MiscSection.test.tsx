/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Platform, PlatformProvider } from "../../../../context/PlatformContext";
import { MiscSection } from "./MiscSection";

vi.mock("../../../../hooks/usePrefs", () => ({
	usePrefs: () => ({ prefs: { screenCaptureBlocked: true }, loaded: true, update: vi.fn() }),
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(cleanup);

function mount(available: boolean) {
	const screenCapture = {
		available: vi.fn(async () => available),
		setBlocked: vi.fn(async () => {}),
		pause: vi.fn(async (ms: number) => Date.now() + ms),
		pausedUntil: vi.fn(async () => 0),
	};
	const platform = { target: "android", shell: { screenCapture } } as unknown as Platform;
	return render(
		<I18nProvider i18n={i18n}>
			<PlatformProvider platform={platform}>
				<MiscSection />
			</PlatformProvider>
		</I18nProvider>,
	);
}

describe("Security > Misc", () => {
	it("holds Block screenshots where the device can block", async () => {
		mount(true);
		expect(await screen.findByText("Misc")).toBeTruthy();
		expect(await screen.findByText("Block screenshots")).toBeTruthy();
	});

	it("renders nothing where it can't, rather than an empty card", async () => {
		const view = mount(false);
		await act(async () => {});
		expect(view.container.textContent).toBe("");
	});
});
