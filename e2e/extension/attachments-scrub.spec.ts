import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { downloadAttachment, openExampleLogin } from "./helpers";

// Scrub metadata through the real extension: the crypto host hands the picked file to the scrub
// worker, seals what comes back, and the download is the scrubbed copy. With the setting off the
// same photo comes back byte for byte. See docs/attachment-metadata-scrubbing.md.

const PHOTO = readFileSync(
	new URL("../../packages/core-rust/tests/fixtures/scrub/photo-gps.jpg", import.meta.url),
);

/** From the first scan's marker to the end of the image: the picture itself, which must not change. */
function scans(jpeg: Buffer): Buffer {
	let at = 2;
	while (jpeg[at + 1] !== 0xda) at += 2 + jpeg.readUInt16BE(at + 2);
	return jpeg.subarray(at, jpeg.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
}

test("scrubs a photo's location on attach, and keeps it with the setting off", async ({
	context,
	extensionId,
}) => {
	const popup = await openExampleLogin(context, extensionId, { detached: true });
	await popup
		.locator('input[type="file"]')
		.setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: PHOTO });
	await expect(popup.getByText("photo.jpg")).toBeVisible();
	await popup
		.getByRole("button", { name: /^(Back|Go back)/i })
		.first()
		.click();

	const scrubbed = await downloadAttachment(popup, "Example Login", "photo.jpg");
	expect(scrubbed.equals(PHOTO)).toBe(false);
	expect(scrubbed.includes("Exif")).toBe(false);
	expect(scrubbed.includes("Fixture")).toBe(false);
	expect(scans(scrubbed).equals(scans(PHOTO))).toBe(true);

	await popup.getByRole("button", { name: "Settings" }).click();
	await popup.getByRole("button", { name: "Security", exact: true }).click();
	const toggle = popup.getByRole("button", { name: "Toggle scrub metadata" });
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");

	await popup
		.getByRole("button", { name: /^(Back|Go back)/i })
		.first()
		.click();
	await popup.getByText("Example Login", { exact: true }).click();
	await popup
		.locator('input[type="file"]')
		.setInputFiles({ name: "photo-2.jpg", mimeType: "image/jpeg", buffer: PHOTO });
	await expect(popup.getByText("photo-2.jpg")).toBeVisible();
	await popup
		.getByRole("button", { name: /^(Back|Go back)/i })
		.first()
		.click();
	const kept = await downloadAttachment(popup, "Example Login", "photo-2.jpg");
	expect(kept.equals(PHOTO)).toBe(true);
});
