import { type Browser, chromium, type Page } from "@playwright/test";
import {
	createVault,
	enterCode,
	expect,
	gotoSync,
	invite,
	PW,
	pairingCodeField,
	test,
	useLocalRelay,
	withoutWebRTC,
} from "./fixtures";

// A phone keeps one sync key for every vault. One that deleted its vault and joined the group again
// came back under a new id beside its old row: listed twice, both rows "This device", with the name
// it was given left on the old one (#283). The inviter goes without WebRTC, as in
// invite-leaving-app.spec.ts: two local browsers often can't reach each other.

const MOBILE_URL = process.env.MOBILE_APP_URL ?? "http://localhost:5199";

async function openApp(browser: Browser): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await page.goto(MOBILE_URL, { waitUntil: "domcontentloaded" });
	await page.locator("#root").waitFor();
	return page;
}

async function join(inviter: Page, joiner: Page, code: string): Promise<void> {
	await joiner.getByRole("button", { name: /Create your vault/i }).click();
	await joiner.getByRole("button", { name: /Join a device/i }).click();
	await enterCode(joiner, code);
	await expect(inviter.getByText(/Is this your device\?/i)).toBeVisible({ timeout: 90_000 });
	await inviter.getByRole("button", { name: /They match, approve/i }).click();
	await expect(joiner.getByRole("button", { name: "Lock vault", exact: true })).toBeVisible({
		timeout: 90_000,
	});
}

/** A second code, once a device has joined and the button reads "Add another device". */
async function inviteAgain(page: Page): Promise<string> {
	await page.getByRole("button", { name: /^Add another device$/i }).click();
	await page.locator('input[type="password"]').first().fill(PW);
	await page.getByRole("button", { name: "Continue", exact: true }).click();
	await expect(pairingCodeField(page)).toBeVisible();
	return pairingCodeField(page).inputValue();
}

async function deleteVault(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Settings" }).click();
	await page.getByRole("button", { name: "General", exact: true }).click();
	await page
		.getByRole("button", { name: /Delete this vault/i })
		.first()
		.click();
	await page.getByLabel(/Master password/i).fill(PW);
	await page
		.getByRole("button", { name: /Delete this vault/i })
		.last()
		.click();
	await expect(page.getByRole("button", { name: /Create your vault/i })).toBeVisible();
}

test("a phone that deletes its vault and joins again is listed once, by its name", async () => {
	test.setTimeout(300_000);
	const browser = await chromium.launch();
	try {
		const inviter = await openApp(browser);
		await withoutWebRTC(inviter);
		await inviter.getByRole("button", { name: /Create your vault/i }).click();
		await createVault(inviter);
		await gotoSync(inviter);
		await useLocalRelay(inviter);

		const phone = await openApp(browser);
		await join(inviter, phone, await invite(inviter));
		await expect(inviter.getByText("Synced · 2 devices")).toBeVisible({ timeout: 90_000 });
		// This device sorts first, so the phone is the second row.
		await inviter
			.getByRole("button", { name: /^Rename / })
			.nth(1)
			.click();
		await inviter.getByLabel("Device name").fill("Laptop");
		await inviter.getByLabel("Device name").press("Enter");
		await expect(inviter.getByRole("button", { name: "Rename Laptop" })).toBeVisible();

		await deleteVault(phone);
		await join(inviter, phone, await inviteAgain(inviter));

		await expect(inviter.getByText("Synced · 2 devices")).toBeVisible({ timeout: 90_000 });
		await expect(inviter.getByRole("button", { name: "Rename Laptop" })).toBeVisible({
			timeout: 90_000,
		});
		await gotoSync(phone);
		await expect(phone.getByText("This device", { exact: true })).toHaveCount(1);
	} finally {
		await browser.close();
	}
});
