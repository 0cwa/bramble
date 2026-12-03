import { detailKind as coreDetailKind, IDENTITY_SLOTS } from "@core/identity/slots";
import { describe, expect, it } from "vitest";
import { detailKind, gateKey } from "./identity-detect";

describe("the content script's slot groups", () => {
	it("agrees with core on every slot's detail kind", () => {
		for (const slot of IDENTITY_SLOTS)
			expect([slot, detailKind(slot)]).toEqual([slot, coreDetailKind(slot)]);
	});

	it("counts each name part apart and every other slot by its family", () => {
		expect(gateKey("name.first")).toBe("name.first");
		expect(gateKey("name.last")).toBe("name.last");
		expect(gateKey("street.line2")).toBe("street");
		expect(gateKey("phone.areaCode")).toBe("phone");
		expect(gateKey("postal.part1")).toBe("postal");
		expect(gateKey("email.confirm")).toBe("email");
	});
});
