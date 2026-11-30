import { useLingui } from "@lingui/react/macro";
import { Eraser, Paperclip } from "lucide-react";
import { usePrefs } from "../../../../hooks/usePrefs";
import { useVaultState } from "../../../../hooks/useVault";
import { Toggle } from "../../../components/ui/toggle";
import { useCanAddFiles } from "../../../hooks/useCanAddFiles";
import { Row, Section } from "./primitives";

/** Security → Attachments. See docs/attachment-metadata-scrubbing.md. */
export function AttachmentsSection() {
	const { prefs, loaded, update } = usePrefs();
	const { canAttachFiles } = useVaultState();
	const canAdd = useCanAddFiles();
	const { t } = useLingui();

	if (!canAttachFiles || !canAdd || !loaded) return null;

	return (
		<Section icon={<Paperclip className="w-4 h-4 text-primary" />} title={t`Attachments`}>
			<Row
				icon={<Eraser className="w-4 h-4 text-primary" />}
				title={t`Scrub metadata`}
				subtitle={t`Removes location, device and author details from files you attach.`}
			>
				<Toggle
					checked={prefs.scrubFileMetadata}
					onChange={(on) => void update("scrubFileMetadata", on)}
					label={t`Toggle scrub metadata`}
				/>
			</Row>
		</Section>
	);
}
