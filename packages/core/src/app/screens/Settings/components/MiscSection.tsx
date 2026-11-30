import { useLingui } from "@lingui/react/macro";
import { Ellipsis } from "lucide-react";
import { useScreenCapture } from "../../../screen-capture";
import { Section } from "./primitives";
import { ScreenCaptureRow } from "./ScreenCaptureRow";

/** Security → Misc: protections that don't fit the other groups. Hidden when it would be empty. */
export function MiscSection() {
	const { available } = useScreenCapture();
	const { t } = useLingui();

	if (!available) return null;

	return (
		<Section icon={<Ellipsis className="w-4 h-4 text-primary" />} title={t`Misc`}>
			<ScreenCaptureRow />
		</Section>
	);
}
