import { api } from "./content-api";

// Whether an identity has reached this device's autofill. The background sets the flag the first
// time one is indexed (browser-saving.ts, IDENTITY_AUTOFILL_SEEN); until then a page whose only
// fillable fields are a name or an address asks the background nothing.

export const IDENTITIES_SEEN_KEY = "pref.identityAutofillSeen";

let seen = false;
let watching = false;

/** Follow the flag. `onSeen` runs when it turns on while the page is open. Once per script. */
export function watchIdentitiesSeen(onSeen: () => void): void {
	if (watching) return;
	watching = true;
	const set = (value: unknown) => {
		const was = seen;
		seen = value === true;
		if (seen && !was) onSeen();
	};
	try {
		api.storage.local
			.get(IDENTITIES_SEEN_KEY)
			.then((stored) => set(stored[IDENTITIES_SEEN_KEY]))
			.catch(() => {});
		api.storage.onChanged.addListener((changes, area) => {
			if (area === "local" && IDENTITIES_SEEN_KEY in changes) {
				set(changes[IDENTITIES_SEEN_KEY]?.newValue);
			}
		});
	} catch {
		// An extension reloaded under the page has no storage left: identity-only pages stay quiet.
	}
}

export function identitiesSeen(): boolean {
	return seen;
}
