// Chromium's autofill field types as Bramble's identity slots, for scoring detection against the
// vendored corpus. See docs/identities.md, "Measuring detection".

import type { IdentitySlot } from "@core/identity/slots";

export const CHROMIUM_TO_SLOT: Record<string, IdentitySlot> = {
	NAME_FULL: "name.full",
	NAME_FIRST: "name.first",
	NAME_MIDDLE: "name.middle",
	NAME_MIDDLE_INITIAL: "name.middleInitial",
	NAME_LAST: "name.last",
	NAME_LAST_FIRST: "name.last1",
	NAME_LAST_SECOND: "name.last2",
	NAME_HONORIFIC_PREFIX: "name.title",
	EMAIL_ADDRESS: "email",
	COMPANY_NAME: "company",
	ADDRESS_HOME_STREET_ADDRESS: "street",
	ADDRESS_HOME_LINE1: "street.line1",
	ADDRESS_HOME_LINE2: "street.line2",
	ADDRESS_HOME_LINE3: "street.line3",
	ADDRESS_HOME_APT_NUM: "street.line2",
	ADDRESS_HOME_STREET_NAME: "street.name",
	ADDRESS_HOME_HOUSE_NUMBER: "street.number",
	ADDRESS_HOME_CITY: "city",
	ADDRESS_HOME_STATE: "region",
	ADDRESS_HOME_ZIP: "postal",
	ADDRESS_HOME_ZIP_PREFIX: "postal.part1",
	ADDRESS_HOME_ZIP_SUFFIX: "postal.part2",
	ADDRESS_HOME_COUNTRY: "country",
	PHONE_HOME_WHOLE_NUMBER: "phone",
	PHONE_HOME_CITY_AND_NUMBER: "phone",
	PHONE_HOME_CITY_AND_NUMBER_WITHOUT_TRUNK_PREFIX: "phone",
	PHONE_HOME_NUMBER: "phone.local",
	PHONE_HOME_CITY_CODE: "phone.areaCode",
	PHONE_HOME_CITY_CODE_WITH_TRUNK_PREFIX: "phone.areaCode",
	PHONE_HOME_COUNTRY_CODE: "phone.countryCode",
	PHONE_HOME_NUMBER_PREFIX: "phone.localPrefix",
	PHONE_HOME_NUMBER_SUFFIX: "phone.localSuffix",
	PHONE_HOME_EXTENSION: "phone.extension",
};

/** Types that must never be an identity field. */
export const HARD_ZERO =
	/^(CREDIT_CARD_|USERNAME|PASSWORD|ACCOUNT_CREATION_PASSWORD|CONFIRMATION_PASSWORD|SEARCH_TERM|PRICE|IBAN|MERCHANT_PROMO_CODE|ONE_TIME_CODE|LOYALTY_MEMBERSHIP_ID)/;

/** Slots scored as one class: one street box is a street either way, a confirmation email is an
 *  email, a middle initial is a middle name, a split postal code is a postal code. */
export function scoreClass(slot: IdentitySlot): string {
	switch (slot) {
		case "street":
			return "street.line1";
		case "phone.national":
			return "phone";
		case "email.confirm":
			return "email";
		case "name.middleInitial":
			return "name.middle";
		case "postal.part1":
		case "postal.part2":
			return "postal";
		default:
			return slot;
	}
}
