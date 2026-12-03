import { describe, expect, it } from "vitest";
import { detailKind, IDENTITY_SLOTS, isIdentitySlot, slotFamily } from "./slots";

describe("slots", () => {
	it("group into the kinds of detail the menu names", () => {
		expect(detailKind("street.line2")).toBe("address");
		expect(detailKind("postal.part1")).toBe("address");
		expect(detailKind("country")).toBe("address");
		expect(detailKind("name.middleInitial")).toBe("name");
		expect(detailKind("phone.extension")).toBe("phone");
		expect(detailKind("email.confirm")).toBe("email");
		expect(detailKind("birthday.year")).toBe("birthday");
		expect(slotFamily("street.number")).toBe("street");
	});

	it("knows its own slots", () => {
		expect(IDENTITY_SLOTS).toHaveLength(35);
		expect(isIdentitySlot("region")).toBe(true);
		expect(isIdentitySlot("password")).toBe(false);
		expect(isIdentitySlot(7)).toBe(false);
	});
});
