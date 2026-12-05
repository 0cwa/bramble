import type { Page } from "@playwright/test";
import { markMetrics } from "../../clients/extension/src/content/mark";
import { expect, test } from "./fixtures";
import {
	cornerBox,
	createVault,
	markOn,
	markPartSize,
	openPopup,
	seedExampleLogin,
} from "./helpers";

// A page whose CSP `style-src` has no 'unsafe-inline' blocks a <style> element a content script
// adds, inside a closed shadow root too. On Wagepoint's sign-in the mark drew its icon at full
// size and the save card came out as bare HTML. Our shadow roots adopt constructed sheets, which
// `style-src` does not govern.

const CSP =
	"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; sandbox allow-forms allow-same-origin allow-scripts allow-popups";

// Signs in without navigating, so the save card lands on this document.
const LOGIN = `<!doctype html><html><head><title>login</title></head><body>
	<form id="login">
		<input id="user" name="username" type="text" autocomplete="username" />
		<input id="pass" name="password" type="password" autocomplete="current-password" />
		<button type="submit">Sign in</button>
	</form>
	<script>
		document.getElementById('login').addEventListener('submit', function (e) {
			e.preventDefault();
			setTimeout(function () { document.getElementById('login').remove(); }, 100);
		});
	</script>
</body></html>`;

async function serve(page: Page): Promise<void> {
	await page.context().route(/example\.com/, (route) =>
		route.request().resourceType() === "document"
			? route.fulfill({
					body: LOGIN,
					headers: { "content-type": "text/html", "content-security-policy": CSP },
				})
			: route.fulfill({ status: 200, body: "" }),
	);
}

test("under a CSP that blocks inline styles, the mark keeps its size and the save card its look", async ({
	context,
	extensionId,
}) => {
	const popup = await context.newPage();
	await createVault(popup, extensionId);
	await openPopup(popup, extensionId);
	await seedExampleLogin(popup);
	await popup.evaluate(() => chrome.storage.local.set({ "pref.autofillTrigger": "icon" }));

	const page = await context.newPage();
	const blocked: string[] = [];
	page.on("console", (m) => {
		if (/Content Security Policy/i.test(m.text())) blocked.push(m.text());
	});
	await serve(page);
	await page.goto("https://example.com/");

	// The icon is the size the field calls for, not the width of the page.
	const user = page.locator("#user");
	await markOn(user);
	const height = (await user.boundingBox())!.height;
	const glyph = await markPartSize(page, user, ".glyph");
	expect(glyph.width).toBeCloseTo(markMetrics(height).glyph, 0);

	// A new login: the card is its own 360px wide, not as wide as its unstyled text.
	await user.fill("bob@example.com");
	await page.locator("#pass").fill("B0b-Csp-Account-Pw");
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page.locator("#bramble-corner-prompt")).toBeAttached({ timeout: 10_000 });
	// A card that has just been put up can have no box for a frame or two.
	const cardWidth = () =>
		cornerBox(page, ".tp-card").then(
			(b) => b.width,
			() => 0,
		);
	await expect.poll(cardWidth, { timeout: 10_000 }).toBeCloseTo(360, 0);

	expect(blocked).toEqual([]);
});
