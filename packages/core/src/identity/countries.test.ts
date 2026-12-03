import { describe, expect, it } from "vitest";
import { COUNTRIES, countryCandidates, resolveCountry } from "./countries";

describe("resolveCountry", () => {
	it("reads a code, a name in any of the given languages, or an ISO name", () => {
		expect(resolveCountry("Canada", ["en"])).toBe("CA");
		expect(resolveCountry("Kanada", ["de"])).toBe("CA");
		expect(resolveCountry("Korea, Republic of", ["en"])).toBe("KR");
		expect(resolveCountry("Bolivia (Plurinational State of)", ["en"])).toBe("BO");
		expect(resolveCountry("PL", ["en"])).toBe("PL");
		expect(resolveCountry("can", ["en"])).toBe("CA");
		expect(resolveCountry("United States of America", ["en"])).toBe("US");
		expect(resolveCountry("USA", ["en"])).toBe("US");
		expect(resolveCountry("Côte d'Ivoire", ["en"])).toBe("CI");
		expect(resolveCountry("Turkey", ["en"])).toBe("TR");
	});

	it("gives up on what it doesn't know", () => {
		expect(resolveCountry("Narnia", ["en"])).toBeNull();
		expect(resolveCountry("", ["en"])).toBeNull();
	});
});

describe("countryCandidates", () => {
	it("starts with the codes, then the names", () => {
		expect(countryCandidates("CA", ["fr-CA"]).slice(0, 4)).toEqual(["CA", "CAN", "124", "Canada"]);
		expect(countryCandidates("DE", ["de"])).toEqual(
			expect.arrayContaining(["DE", "DEU", "276", "Deutschland", "Germany"]),
		);
		expect(countryCandidates("KR", ["en"])).toEqual(
			expect.arrayContaining(["Korea, Republic of", "South Korea", "Republic of Korea"]),
		);
	});

	it("keeps a country it couldn't resolve as written", () => {
		expect(countryCandidates("Narnia", ["en"])).toEqual(["Narnia"]);
	});
});

describe("COUNTRIES", () => {
	it("holds every ISO country with its calling code and trunk prefix", () => {
		expect(COUNTRIES.length).toBeGreaterThanOrEqual(249);
		expect(COUNTRIES.find((c) => c.alpha2 === "IT")).toMatchObject({
			calling: "39",
			trunk: "0",
			trunkKept: true,
		});
		expect(COUNTRIES.find((c) => c.alpha2 === "US")).toMatchObject({ calling: "1", trunk: null });
		expect(COUNTRIES.find((c) => c.alpha2 === "PR")).toMatchObject({ calling: "1", trunk: null });
		expect(COUNTRIES.find((c) => c.alpha2 === "HU")).toMatchObject({ calling: "36", trunk: "06" });
		expect(COUNTRIES.find((c) => c.alpha2 === "GB")).toMatchObject({
			alpha3: "GBR",
			numeric: "826",
			calling: "44",
			trunk: "0",
		});
		expect(COUNTRIES.find((c) => c.alpha2 === "VA")?.calling).toBe("39");
		expect(COUNTRIES.find((c) => c.alpha2 === "SH")?.calling).toBe("290");
	});
});

describe("fold", () => {
	it("keeps the marks of scripts that write vowels with them", async () => {
		const { fold } = await import("./fold");
		expect(fold("নামের প্রথম অংশ")).toBe("নামের প্রথম অংশ");
		expect(fold("Téléphone")).toBe("telephone");
	});
});
