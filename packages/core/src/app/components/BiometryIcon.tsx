import { Fingerprint, LockKeyhole, ScanFace, Watch } from "lucide-react";
import type { BiometryType } from "../../adapters/biometric";

/** Face ID and Optic ID get the face, the watch its own glyph, a passcode-only device the lock,
 * everything else the fingerprint. */
export function BiometryIcon({ type, className }: { type: BiometryType; className?: string }) {
	const Icon =
		type === "passcode"
			? LockKeyhole
			: type === "faceId" || type === "opticId"
				? ScanFace
				: type === "appleWatch"
					? Watch
					: Fingerprint;
	return <Icon className={className} />;
}
