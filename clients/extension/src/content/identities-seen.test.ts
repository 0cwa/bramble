import { describe, expect, it } from "vitest";
import { IDENTITY_AUTOFILL_SEEN } from "../browser-saving";
import { IDENTITIES_SEEN_KEY } from "./identities-seen";

describe("identities seen", () => {
	it("reads the flag the background writes", () => {
		expect(IDENTITIES_SEEN_KEY).toBe(IDENTITY_AUTOFILL_SEEN);
	});
});
