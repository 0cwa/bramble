// /audit's "from you" is what Bramble kept, from funds.bramble.sh/kept. A production build reads it
// when it's built; the browser asks again, which is all a dev server does, so here it's faked.

import { expect, type Page, test } from "@playwright/test";

const KEPT = "https://funds.bramble.sh/kept";

async function published(page: Page, answer: { status: number; body?: unknown }) {
	await page.route(KEPT, (route) =>
		route.fulfill({
			status: answer.status,
			headers: { "access-control-allow-origin": "*" },
			json: answer.body ?? { error: "not_ready" },
		}),
	);
}

const card = (page: Page) => page.locator('[data-audit="card"]');

test("shows what was kept, with the pledge, and the day it was taken", async ({ page }) => {
	await published(page, {
		status: 200,
		body: { since: "2026-11-01", updated: "2026-12-20", kept: { cad: 1900, eur: 1230, usd: 1330 } },
	});
	await page.goto("/audit");
	await expect(card(page).getByText("€10,500", { exact: true })).toBeVisible();
	await expect(card(page).getByText("€1,230 from you")).toBeVisible();
	await expect(card(page).getByText("Updated 20 December 2026")).toBeVisible();
	await expect(page.locator('[data-audit="raised-bar"]')).toHaveAttribute("style", "width: 4.5%;");
});

test("without a figure, shows the pledge alone and no date", async ({ page }) => {
	await published(page, { status: 503 });
	const asked = page.waitForResponse(KEPT);
	await page.goto("/audit");
	await asked;
	await expect(card(page).getByText("€9,270", { exact: true })).toBeVisible();
	await expect(card(page).getByText(/from you/)).toBeHidden();
	await expect(card(page).getByText(/Updated/)).toBeHidden();
});

test("a malformed figure is ignored", async ({ page }) => {
	await published(page, { status: 200, body: { updated: "yesterday", kept: { eur: "lots" } } });
	const asked = page.waitForResponse(KEPT);
	await page.goto("/audit");
	await asked;
	await expect(card(page).getByText(/from you/)).toBeHidden();
});
