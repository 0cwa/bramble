// Which fields on a page ask about a person, which of them one pick fills, and whether that
// section is asking about the person at all. See docs/identities.md, "Detecting an identity form".

import type { IdentitySlot } from "@core/identity/slots";
import type { FormField, PageFieldModel, PageScan } from "./detection";

export interface IdentityField {
	el: FormField;
	slot: IdentitySlot;
	/** Came from a token, an email or tel type, or a strong term. */
	strong: boolean;
}

/** The fields one pick fills. Only sections that pass the gate are returned. */
export interface IdentitySection {
	fields: IdentityField[];
	mode?: "shipping" | "billing";
}

/** The page's identity sections. */
export function identitySections(
	_scan: PageScan,
	_model: Omit<PageFieldModel, "identity">,
): IdentitySection[] {
	return [];
}
