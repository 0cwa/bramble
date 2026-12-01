import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, launchExtensionContext, test } from "./fixtures";
import { createVault, expectUnlocked, openPopup } from "./helpers";
import { walkScreensAtEverySize } from "./text-size-walk";

// Text size (docs/display-accessibility.md), in the extension popup.

test("Text size applies at once, survives reopening, and goes back to the system's", async ({
	context,
	extensionId,
}) => {
	const page = await context.newPage();
	await createVault(page, extensionId);
	await openPopup(page, extensionId);
	await expectUnlocked(page);
	await page.getByRole("button", { name: "Settings", exact: true }).click();

	const size = page.getByLabel("Size", { exact: true });
	await expect(size).toHaveValue("system");
	await size.selectOption("2");
	const rootSize = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
	expect(await rootSize()).toBe("32px");

	await openPopup(page, extensionId);
	expect(await rootSize()).toBe("32px");

	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByLabel("Size", { exact: true }).selectOption("system");
	expect(await rootSize()).toBe("16px");
});

test("the popup reflows at every text size, with entry names in full", async ({
	context,
	extensionId,
}) => {
	const page = await context.newPage();
	await createVault(page, extensionId);
	await page.setViewportSize({ width: 500, height: 550 });
	await openPopup(page, extensionId);
	await expectUnlocked(page);
	expect(await walkScreensAtEverySize(page)).toEqual([]);
});

test("System follows the browser's font size", async () => {
	// Chrome's Settings, Appearance, Font size "Large" is 20px.
	const profileDir = mkdtempSync(path.join(tmpdir(), "bramble-e2e-"));
	mkdirSync(path.join(profileDir, "Default"));
	writeFileSync(
		path.join(profileDir, "Default", "Preferences"),
		JSON.stringify({ webkit: { webprefs: { default_font_size: 20 } } }),
	);
	const { context, extensionId } = await launchExtensionContext(profileDir);
	try {
		const page = await context.newPage();
		await createVault(page, extensionId);
		await openPopup(page, extensionId);
		await expectUnlocked(page);
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
			"20px",
		);
		await page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(page.getByRole("option", { name: "System (125%)" })).toBeAttached();
	} finally {
		await context.close();
		rmSync(profileDir, { recursive: true, force: true });
	}
});
