import { describe, expect, it } from "vitest";
import { regionCandidates, regionList } from "./regions";

describe("regionCandidates", () => {
	it("gives a province's code and name, as stored first", () => {
		expect(regionCandidates("Ontario", "CA")).toEqual(["Ontario", "ON"]);
		expect(regionCandidates("ON", "CA")).toEqual(["ON", "Ontario"]);
		expect(regionCandidates("on", "CA")).toEqual(["on", "ON", "Ontario"]);
	});

	it("reads dotted and traditional abbreviations", () => {
		expect(regionCandidates("Ont.", "CA")).toContain("ON");
		expect(regionCandidates("B.C.", "CA")).toEqual(["B.C.", "BC", "British Columbia"]);
		expect(regionCandidates("N.Y.", "US")).toContain("New York");
		expect(regionCandidates("Victoria", "AU")).toEqual(["Victoria", "VIC"]);
	});

	it("keeps anything else as typed", () => {
		expect(regionCandidates("Bavaria", "DE")).toEqual(["Bavaria"]);
		expect(regionCandidates("Atlantis", "CA")).toEqual(["Atlantis"]);
		expect(regionCandidates("Ontario", undefined)).toEqual(["Ontario"]);
	});
});

describe("regionList", () => {
	it("lists the provinces, states and territories a country's forms offer", () => {
		expect(regionList("CA")).toHaveLength(13);
		expect(regionList("US")?.length).toBeGreaterThanOrEqual(51);
		expect(regionList("AU")).toHaveLength(8);
		expect(regionList("DE")).toBeUndefined();
	});
});
