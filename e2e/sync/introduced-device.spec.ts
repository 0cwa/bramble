import { popupUrl, unlock } from "../extension/helpers";
import {
	addLogin,
	enterCode,
	expect,
	gotoSync,
	PW,
	pairWithPhone,
	test,
	timeEdit,
} from "./fixtures";

// The report of 2026-12-01 (docs/p2p-sync-revocation-hardening.md, "A device the roster doesn't
// hold"): a browser locked while the phone added another browser, and the phone went away before it
// could pass the newcomer on. The newcomer knows the first browser; the first browser doesn't know
// it, and used to turn it away in silence.

test("a device added while this one was away waits here, and syncs once let in", async ({
	ext,
	ext2,
	mobile,
}) => {
	// Three devices, two pairings and a reconnect: past the suite's three minutes.
	test.setTimeout(360_000);
	const first = await pairWithPhone(ext, mobile);
	await first.waitForTimeout(6_000);

	await test.step("the first browser locks, which stops its sync", async () => {
		await first.getByRole("button", { name: "Lock vault", exact: true }).click();
	});

	await test.step("the phone adds a second browser", async () => {
		await gotoSync(mobile.page);
		await mobile.page.getByRole("button", { name: /^Add another device$/i }).click();
		await mobile.page.locator('input[type="password"]').first().fill(PW);
		await mobile.page.getByRole("button", { name: "Continue", exact: true }).click();
		const code = await mobile.page.locator("textarea[readonly]").inputValue();
		await ext2.page.getByRole("button", { name: /Join a device/i }).click();
		await enterCode(ext2.page, code);
		await expect(mobile.page.getByText(/Is this your device\?/i)).toBeVisible({ timeout: 90_000 });
		await mobile.page.getByRole("button", { name: /They match, approve/i }).click();
		await expect(ext2.page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible({
			timeout: 90_000,
		});
		await ext2.page.waitForTimeout(6_000);
	});

	await test.step("the phone goes away, and the first browser unlocks", async () => {
		await mobile.page.goto("about:blank");
		await unlock(first, PW);
	});

	const sync = await ext.context.newPage();
	await sync.goto(popupUrl(ext.extensionId));
	const heading = sync.getByRole("heading", { name: /Device sync/i });
	if (!(await heading.isVisible().catch(() => false))) await gotoSync(sync);

	await test.step("the first browser shows the newcomer waiting, and lets it in", async () => {
		await expect(sync.getByText(/is waiting to sync with this device/)).toBeVisible({
			timeout: 90_000,
		});
		await expect(sync.getByText("Let it in if it's yours.")).toBeVisible();
		await expect(sync.getByText(/2 devices/)).toBeVisible();
		await sync.getByRole("button", { name: /^Let .+ in$/ }).click();
		await expect(sync.getByText(/is waiting to sync with this device/)).toHaveCount(0);
		await expect(sync.getByText(/3 devices/)).toBeVisible({ timeout: 30_000 });
	});

	await test.step("and the two browsers sync", async () => {
		const second = await ext2.context.newPage();
		await second.goto(popupUrl(ext2.extensionId));
		await expect(second.getByRole("button", { name: /Add New/i })).toBeVisible();
		// The closed hearing is followed by a new connection at the next announce, within 30 s.
		await addLogin(second, "Added by the newcomer");
		await expect(first.getByText("Added by the newcomer")).toBeVisible({ timeout: 60_000 });
		await timeEdit(first, second, "first to newcomer");
	});
});
