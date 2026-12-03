import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { CircleHelp } from "lucide-react";
import type { EntryMode } from "./types";

function updateLine(): string {
	return i18n._(msg`Update Bramble to open this`);
}

/** The list row of an entry whose own mode couldn't project it. */
export function brokenRow(): ReturnType<EntryMode["row"]> {
	return { icon: CircleHelp, secondary: i18n._(msg`Can't show this entry`), copyItems: [] };
}

function UnknownDetail() {
	return <p className="text-sm text-muted-foreground">{updateLine()}</p>;
}

function noForm(): never {
	throw new Error("an entry of a type this build doesn't know has no form");
}

/**
 * An entry of a type a newer Bramble made. Shown by name and never edited, so this build can't
 * rewrite it as something it understands. See docs/identities.md, "Rolling out".
 */
export const unknownMode: EntryMode<"unknown"> = {
	type: "unknown",
	get label() {
		return i18n._(msg`Item`);
	},
	description: "",
	icon: CircleHelp,
	readOnly: true,

	emptyForm: noForm,
	toForm: noForm,
	toEntry: noForm,

	Fields: () => null,
	Detail: UnknownDetail,

	row: () => ({ icon: CircleHelp, secondary: updateLine(), copyItems: [] }),
	searchText: () => "",
};
