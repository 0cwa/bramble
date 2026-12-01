import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { ArrowRightLeft } from "lucide-react";
import { MoveEntriesDialog } from "../components/MoveEntriesDialog";
import type { BulkAction, BulkActionDialogProps } from "./types";

function MoveDialog({ open, onClose, onDone, entries }: BulkActionDialogProps) {
	return <MoveEntriesDialog open={open} entries={entries} onClose={onClose} onDone={onDone} />;
}

export const moveAction: BulkAction = {
	id: "move",
	get label() {
		return i18n._(msg`Move to vault`);
	},
	icon: ArrowRightLeft,
	isAvailable: (_platform, ctx) => ctx.vaultCount > 1,
	Dialog: MoveDialog,
};
