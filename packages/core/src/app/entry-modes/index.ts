import type { VisibleEntryType } from "../../hooks/useVault";
import { cardMode } from "./card";
import { loginMode } from "./login";
import { noteMode } from "./note";
import { sshKeyMode } from "./ssh-key";
import type { EntryMode } from "./types";
import { unknownMode } from "./unknown";

/** Entry-mode registry: the extension point. Add a kind to EntryType, write a descriptor, register here.
 * Partial while a type is being built: an unregistered one shows read-only, as from a newer build. */
const entryModes: Partial<Record<VisibleEntryType, EntryMode>> = {
	login: loginMode,
	card: cardMode,
	note: noteMode,
	"ssh-key": sshKeyMode,
};

/** Display order for the "Add new" menu. */
export const modeList: EntryMode[] = [loginMode, cardMode, noteMode, sshKeyMode];

/** True for a type this build has a mode for. */
export function isKnownEntryType(type: string): type is VisibleEntryType {
	return Object.hasOwn(entryModes, type);
}

/** Resolve an entry mode by type; a type this build doesn't know gets the read-only `unknownMode`. */
export function getEntryMode(type: string): EntryMode<VisibleEntryType | "unknown"> {
	return (isKnownEntryType(type) && entryModes[type]) || unknownMode;
}

export type { EntryMode } from "./types";
