// Links to a part of a page: any section heading on the docs and plain pages. Replies on GitHub
// and in forums point at these, so a link has to land on the right place and show it. The home
// page's FAQ and the blog are tested in the marketing pages' repository (docs/website-split.md).

import { expect, test } from "@playwright/test";

test("headings on a hand-written page get ids and links", async ({ page }) => {
	await page.goto("/transparency#security-problems");
	const heading = page.getByRole("heading", { name: "Security problems", exact: true });
	await expect(heading).toHaveAttribute("id", "security-problems");
	await expect(heading).toBeInViewport();
	await expect(page.getByRole("link", { name: "Link to “Releases”" })).toHaveAttribute(
		"href",
		"#releases",
	);
});

test("docs headings keep their ids and get links", async ({ page }) => {
	await page.goto("/docs/export-your-vault");
	await expect(page.getByRole("link", { name: "Link to “Export as KeePass”" })).toHaveAttribute(
		"href",
		"#export-as-keepass",
	);
	await expect(page.getByRole("heading", { name: "Export as KeePass", exact: true })).toBeVisible();

	// A heading quoting the app keeps its quotes in the link's name.
	await page.goto("/docs/android-autofill-not-showing-logins");
	await expect(page.getByRole("link", { name: "Link to ““No sign-in info””" })).toBeAttached();
});
