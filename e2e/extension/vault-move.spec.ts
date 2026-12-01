import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { addLogin, createVault, expectUnlocked, openPopup, unlock } from "./helpers";

/** Two vaults, with the popup open and unlocked on Vault 1. */
async function onVault1(context: BrowserContext, extensionId: string): Promise<Page> {
	for (let i = 0; i < 2; i++) await createVault(await context.newPage(), extensionId);
	const popup = await context.newPage();
	await openPopup(popup, extensionId);
	await expectUnlocked(popup);
	await switchTo(popup, /Vault 1/);
	return popup;
}

async function switchTo(popup: Page, vault: RegExp) {
	await popup.getByTestId("active-vault-label").click();
	await popup.getByRole("menuitem", { name: vault }).click();
	await unlock(popup);
}

const listed = (popup: Page, name: string) =>
	popup.getByRole("main").getByText(name, { exact: true });

test("moves an entry into another vault, and it leaves the first once that's open again", async ({
	context,
	extensionId,
}) => {
	const popup = await onVault1(context, extensionId);
	await addLogin(popup, "Netflix");
	await addLogin(popup, "Bank");

	await listed(popup, "Netflix").click();
	await popup.getByRole("button", { name: "Move to another vault" }).click();
	const modal = popup.getByRole("dialog");
	await expect(modal.getByRole("heading", { name: "Move 1 entry to" })).toBeVisible();
	await modal.getByRole("button", { name: /Vault 2/ }).click();

	await expect(popup.getByText("Unlock to finish moving.")).toBeVisible();
	await unlock(popup);
	await expect(popup.getByText("Moved to Vault 2")).toBeVisible();
	await expect(popup.getByTestId("active-vault-label")).toHaveText("Vault 2");
	await expect(listed(popup, "Netflix")).toBeVisible();

	await switchTo(popup, /Vault 1/);
	await expect(listed(popup, "Bank")).toBeVisible();
	await expect(listed(popup, "Netflix")).toHaveCount(0);

	// Gone for good: not back after the vault is opened again.
	const again = await context.newPage();
	await openPopup(again, extensionId);
	await expectUnlocked(again);
	await expect(listed(again, "Bank")).toBeVisible();
	await expect(listed(again, "Netflix")).toHaveCount(0);
});

test("copies a selection, keeping it in both vaults", async ({ context, extensionId }) => {
	const popup = await onVault1(context, extensionId);
	await addLogin(popup, "Wi-Fi");
	await addLogin(popup, "Router");

	await popup.getByRole("button", { name: "Select items" }).click();
	await popup.getByRole("button", { name: "Select all" }).click();
	await popup.getByRole("button", { name: "Actions" }).click();
	await popup.getByRole("menuitem", { name: "Move to vault" }).click();
	const modal = popup.getByRole("dialog");
	await modal.getByText("Keep a copy in Vault 1").click();
	await expect(modal.getByRole("heading", { name: "Copy 2 entries to" })).toBeVisible();
	await modal.getByRole("button", { name: /Vault 2/ }).click();

	await expect(popup.getByText("Unlock to finish copying.")).toBeVisible();
	await unlock(popup);
	await expect(popup.getByText("Copied to Vault 2")).toBeVisible();
	await expect(listed(popup, "Wi-Fi")).toBeVisible();
	await expect(listed(popup, "Router")).toBeVisible();

	await switchTo(popup, /Vault 1/);
	await expect(listed(popup, "Wi-Fi")).toBeVisible();
	await expect(listed(popup, "Router")).toBeVisible();
});

test("cancelling at the other vault's unlock screen leaves everything where it was", async ({
	context,
	extensionId,
}) => {
	const popup = await onVault1(context, extensionId);
	await addLogin(popup, "Netflix");
	await listed(popup, "Netflix").click();
	await popup.getByRole("button", { name: "Move to another vault" }).click();
	await popup
		.getByRole("dialog")
		.getByRole("button", { name: /Vault 2/ })
		.click();

	// A window of its own would leave the move behind in this one.
	await expect(popup.getByText("Unlock to finish moving.")).toBeVisible();
	await expect(popup.getByRole("button", { name: "Open in window" })).toHaveCount(0);
	await popup.getByRole("button", { name: "Cancel" }).click();
	await expect(popup.getByText("Unlock to finish moving.")).toHaveCount(0);
	await expect(popup.getByRole("button", { name: "Open in window" })).toBeVisible();
	await unlock(popup);
	await expect(popup.getByTestId("active-vault-label")).toHaveText("Vault 1");
	await expect(listed(popup, "Netflix")).toBeVisible();

	await switchTo(popup, /Vault 2/);
	await expect(listed(popup, "Netflix")).toHaveCount(0);
	await switchTo(popup, /Vault 1/);
	await expect(listed(popup, "Netflix")).toBeVisible();
});

// Moving one back before the first vault has been opened again: that vault still holds the
// original, due to be deleted. The copy coming back must not fold into it and go with it.
test("moving an entry straight back keeps it in the vault it went back to", async ({
	context,
	extensionId,
}) => {
	const popup = await onVault1(context, extensionId);
	await addLogin(popup, "Netflix");
	await listed(popup, "Netflix").click();
	await popup.getByRole("button", { name: "Move to another vault" }).click();
	await popup
		.getByRole("dialog")
		.getByRole("button", { name: /Vault 2/ })
		.click();
	await unlock(popup);
	await expect(popup.getByText("Moved to Vault 2")).toBeVisible();

	await listed(popup, "Netflix").click();
	await popup.getByRole("button", { name: "Move to another vault" }).click();
	await popup
		.getByRole("dialog")
		.getByRole("button", { name: /Vault 1/ })
		.click();
	await unlock(popup);
	await expect(popup.getByText("Moved to Vault 1")).toBeVisible();
	await popup.getByRole("button", { name: "Go to vault" }).click();
	await expect(listed(popup, "Netflix")).toBeVisible();

	await switchTo(popup, /Vault 2/);
	await expect(listed(popup, "Netflix")).toHaveCount(0);
	await switchTo(popup, /Vault 1/);
	await expect(listed(popup, "Netflix")).toBeVisible();
});
