import { Share } from "@capacitor/share";
import { armFilePickGrace } from "./auto-lock";

/** Hand text to the system share sheet. On Android the sheet pauses the app, so the lock is held
 * off as for a file picker. Dismissing the sheet rejects, and is not a failure. */
export async function shareText(text: string): Promise<void> {
	armFilePickGrace();
	try {
		await Share.share({ text });
	} catch (e) {
		if (!/cancel/i.test(String((e as Error)?.message))) throw e;
	}
}
