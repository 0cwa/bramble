import { describe, expect, it } from "vitest";
import type { Entry } from "../hooks/useVault";
import { loginHosts, toAutofillIndex } from "./autofill-index";

describe("loginHosts", () => {
	it("lines each URL's port up with its hostname", () => {
		expect(
			loginHosts([
				"http://nas.local:5000/webman",
				"androidapp://com.synology.dsfile",
				"",
				"https://nas.local",
				"http://[fe80::1]:8080/",
			]),
		).toEqual({
			hostnames: ["nas.local", "nas.local", "[fe80::1]"],
			ports: ["5000", "", "8080"],
		});
	});

	it("leaves ports out when no URL names one", () => {
		expect(loginHosts(["https://example.com/login", "example.org"])).toEqual({
			hostnames: ["example.com", "example.org"],
		});
	});

	it("reads a bare host with a port as https", () => {
		expect(loginHosts(["example.com:1234", "localhost:8080/admin", "192.168.1.10:5000"])).toEqual({
			hostnames: ["example.com", "localhost", "192.168.1.10"],
			ports: ["1234", "8080", "5000"],
		});
	});

	it("reads a scheme's own default port as none", () => {
		expect(loginHosts(["https://nas.local:443", "http://nas.local:80"])).toEqual({
			hostnames: ["nas.local", "nas.local"],
		});
		expect(loginHosts(["http://nas.local:443"]).ports).toEqual(["443"]);
	});
});

describe("toAutofillIndex", () => {
	it("projects an identity without its custom fields or notes, and skips an archived one", () => {
		const identity = {
			type: "identity",
			id: "i1",
			name: "Jane",
			person: { first: "Jane", last: "Doe" },
			email: "jane@example.com",
			address: { city: "Toronto", country: "CA" },
			birthday: "1990-08-15",
			notes: "private",
			customFields: [{ key: "Passport", value: "X123" }],
		} as unknown as Entry;
		const archived = { ...identity, id: "i2", archivedAt: 1 } as unknown as Entry;
		expect(toAutofillIndex([identity, archived])).toEqual([
			{
				type: "identity",
				id: "i1",
				name: "Jane",
				person: { first: "Jane", last: "Doe" },
				email: "jane@example.com",
				address: { city: "Toronto", country: "CA" },
				birthday: "1990-08-15",
			},
		]);
	});

	it("fills a login's Login ID as its username, and never fills recovery codes by name", () => {
		const login = {
			type: "login",
			id: "l1",
			name: "Example",
			urls: ["https://example.com"],
			username: "albert",
			password: "pw",
			customFields: [
				{ key: "Codes", value: "a1\nb2", hidden: true, type: "codes" },
				{ key: "Private mail", value: "a@example.org", type: "login-id" },
				{ key: "Account", value: "4471", type: "link" },
				{ key: "PIN", value: "1234", hidden: true },
			],
		} as unknown as Entry;
		expect(toAutofillIndex([login])[0]).toMatchObject({
			username: "a@example.org",
			customFields: [
				{ key: "Account", value: "4471" },
				{ key: "PIN", value: "1234" },
			],
		});
	});

	it("carries a login's ports into its index entry", () => {
		const login = {
			type: "login",
			id: "dsm",
			name: "DSM",
			urls: ["http://192.168.1.10:5000"],
			username: "admin",
			password: "pw",
			subdomainMatch: "exact",
		} as unknown as Entry;
		expect(toAutofillIndex([login])[0]).toMatchObject({
			hostnames: ["192.168.1.10"],
			ports: ["5000"],
			subdomainMatch: "exact",
		});
	});

	// The macOS suggestions rank a site's logins by it, the latest first.
	it("carries when a login was last used", () => {
		const login = {
			type: "login",
			id: "gh",
			name: "GitHub",
			urls: ["https://github.com"],
			username: "me",
			password: "pw",
			lastUsedAt: 1_700_000_000_000,
		} as unknown as Entry;
		expect(toAutofillIndex([login])[0]).toMatchObject({ lastUsedAt: 1_700_000_000_000 });
	});

	it("drops bramble.sh passkeys from the index but keeps the entry's others", () => {
		const pk = (credentialId: string, rpId: string) => ({
			credentialId,
			rpId,
			userHandle: "dXNlcg",
			alg: -7,
			publicKeyCose: "pk",
			privateKey: "sk",
			signCount: 0,
			createdAt: 0,
		});
		const both = {
			type: "login",
			id: "both",
			name: "Both",
			urls: ["https://example.com"],
			username: "u",
			password: "p",
			passkeys: [pk("unlock", "bramble.sh"), pk("site", "example.com")],
		} as unknown as Entry;
		const onlyUnlock = {
			type: "login",
			id: "only",
			name: "Vault",
			urls: [],
			username: "vault@local",
			password: "",
			passkeys: [pk("unlock2", "bramble.sh")],
		} as unknown as Entry;
		const [a, b] = toAutofillIndex([both, onlyUnlock]) as {
			passkeys?: { credentialId: string }[];
		}[];
		expect(a?.passkeys?.map((p) => p.credentialId)).toEqual(["site"]);
		expect(b?.passkeys).toBeUndefined();
	});

	it("projects an unlock-key entry as its own item, for the macOS AutoFill extension only", () => {
		const passkey = {
			credentialId: "Y2lk",
			rpId: "bramble.sh",
			userHandle: "dWg=",
			alg: -7,
			publicKeyCose: "pk",
			privateKey: "sk",
			signCount: 0,
			createdAt: 0,
		};
		const entry = { id: "u", type: "unlock-key", name: "bramble.sh", passkey } as unknown as Entry;
		expect(toAutofillIndex([entry])).toEqual([{ type: "unlock-key", id: "u", passkey }]);
	});
});
