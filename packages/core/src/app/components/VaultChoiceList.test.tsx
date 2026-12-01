/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { type Platform, PlatformProvider } from "../../context/PlatformContext";
import { VaultChoiceList } from "./VaultChoiceList";

vi.mock("../../hooks/useVaultRegistry", () => ({
	useVaultRegistry: () => ({
		vaults: [
			{ id: "v1", label: "Family", createdAt: 1, number: 1 },
			{ id: "v2", label: "Work", createdAt: 2, number: 2 },
		],
	}),
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(cleanup);

const device = (publicKey: string) => ({
	id: publicKey,
	publicKey,
	label: publicKey,
	addedAt: 1,
	hlc: { wall: 1, counter: 0, node: publicKey },
});

it("says which vaults sync, with how many devices and when, and which stay on this device", async () => {
	const meta = new Map<string, unknown>([
		[
			"sync.group:v1",
			{ groupKey: "g", roster: { devices: ["me", "phone", "laptop"].map(device), revoked: [] } },
		],
		["sync.lastSyncedAt:v1", Date.now() - 5 * 60_000],
	]);
	const platform = {
		storage: { getMeta: async (k: string) => meta.get(k) },
	} as unknown as Platform;
	render(
		<I18nProvider i18n={i18n}>
			<PlatformProvider platform={platform}>
				<VaultChoiceList onSelect={() => {}} />
			</PlatformProvider>
		</I18nProvider>,
	);
	const rows = screen.getAllByTestId("vault-row");
	await waitFor(() => expect(rows[0]!.textContent).toContain("Synced · 3 devices · 5 minutes ago"));
	expect(rows[1]!.textContent).toContain("This device only");
	expect(rows.map((r) => r.textContent).join()).not.toContain("Created on");
});
