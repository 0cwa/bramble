import { expect, test } from "./fixtures";
import { addLogin, createVault, entryRow, openPopup, seedExampleLogin } from "./helpers";

// #369: a Korean IME built 네이버 in the vault search box as ㄴㅔㅇㅣㅂㅓ. The keys below are the ones
// Windows' Korean IME sends for `spdlqj`: each syllable is composed, then committed as the next
// key starts a new one.
test("composes Korean in the vault search box", async ({ context, extensionId }) => {
	await createVault(await context.newPage(), extensionId);
	const popup = await context.newPage();
	await openPopup(popup, extensionId);
	await seedExampleLogin(popup);
	await addLogin(popup, "네이버");

	const search = popup.getByLabel("Search vault");
	await search.focus();
	const cdp = await context.newCDPSession(popup);
	const compose = (text: string) =>
		cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
	const commit = (text: string) => cdp.send("Input.insertText", { text });

	await compose("ㄴ");
	await compose("네");
	await compose("넹");
	await commit("네");
	await compose("이");
	await compose("입");
	await commit("이");
	await compose("버");
	await commit("버");

	await expect(search).toHaveValue("네이버");
	await expect(entryRow(popup, "네이버")).toBeVisible();
	await expect(entryRow(popup, "Example Login")).toHaveCount(0);
});
