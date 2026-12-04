// node --test scripts/dnf-index.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { primaryPackages, repomdData } from "./dnf-index.ts";
import { LIVE } from "./r2.ts";

// Trimmed from what createrepo_c 0.17 writes for the 0.25.0 RPMs.
const REPOMD = `<?xml version="1.0" encoding="UTF-8"?>
<repomd xmlns="http://linux.duke.edu/metadata/repo" xmlns:rpm="http://linux.duke.edu/metadata/rpm">
  <revision>1796360901</revision>
  <data type="primary">
    <checksum type="sha256">${"a".repeat(64)}</checksum>
    <open-checksum type="sha256">${"b".repeat(64)}</open-checksum>
    <location href="repodata/${"a".repeat(64)}-primary.xml.gz"/>
    <size>892</size>
  </data>
  <data type="filelists">
    <checksum type="sha256">${"c".repeat(64)}</checksum>
    <location href="repodata/${"c".repeat(64)}-filelists.xml.gz"/>
  </data>
</repomd>
`;

const PRIMARY = `<?xml version="1.0" encoding="UTF-8"?>
<metadata xmlns="http://linux.duke.edu/metadata/common" xmlns:rpm="http://linux.duke.edu/metadata/rpm" packages="2">
<package type="rpm">
  <name>bramble</name>
  <arch>aarch64</arch>
  <checksum type="sha256" pkgid="YES">${"d".repeat(64)}</checksum>
  <location href="packages/Bramble-0.25.0-1.aarch64.rpm"/>
</package>
<package type="rpm">
  <name>bramble</name>
  <arch>x86_64</arch>
  <location href="packages/Bramble-0.25.0-1.x86_64.rpm"/>
  <checksum pkgid="YES" type="sha256">${"e".repeat(64)}</checksum>
</package>
</metadata>
`;

describe("repomdData", () => {
	it("reads where the primary index is and the checksum the signed repomd holds it to", () => {
		assert.deepEqual(repomdData(REPOMD, "primary"), {
			path: `repodata/${"a".repeat(64)}-primary.xml.gz`,
			sha256: "a".repeat(64),
		});
	});

	it("takes the checksum of the file, not of its decompressed contents", () => {
		assert.notEqual(repomdData(REPOMD, "primary").sha256, "b".repeat(64));
	});

	it("refuses a repomd that names no primary index", () => {
		assert.throws(() => repomdData("<repomd></repomd>", "primary"), /no primary/);
	});

	it("refuses a checksum weaker than SHA-256 rather than trusting it", () => {
		const sha1 = REPOMD.replace(
			`<checksum type="sha256">${"a".repeat(64)}`,
			`<checksum type="sha1">${"a".repeat(40)}`,
		);
		assert.throws(() => repomdData(sha1, "primary"), /primary has no SHA-256/);
	});
});

describe("primaryPackages", () => {
	it("reads each package's path and checksum, in any attribute order", () => {
		assert.deepEqual(primaryPackages(PRIMARY), [
			{ path: "packages/Bramble-0.25.0-1.aarch64.rpm", sha256: "d".repeat(64) },
			{ path: "packages/Bramble-0.25.0-1.x86_64.rpm", sha256: "e".repeat(64) },
		]);
	});

	it("refuses a package with no SHA-256 rather than carrying it over unchecked", () => {
		const unchecked = PRIMARY.replace(/<checksum type="sha256" pkgid="YES">d+<\/checksum>/, "");
		assert.throws(
			() => primaryPackages(unchecked),
			/packages\/Bramble-0\.25\.0-1\.aarch64\.rpm has no SHA-256/,
		);
	});

	it("reads an empty repository as no packages", () => {
		assert.deepEqual(primaryPackages('<metadata packages="0">\n</metadata>'), []);
	});
});

// The file users install. dnf and zypper trust whatever it says, so a typo here is a repository
// nobody verifies.
describe("bramble.repo", () => {
	const repo = readFileSync(
		new URL("../clients/desktop/rpm/bramble.repo", import.meta.url),
		"utf8",
	);
	const setting = (key: string) => repo.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1];

	it("points at the published repository and key", () => {
		assert.equal(setting("baseurl"), `${LIVE}/rpm`);
		assert.equal(setting("gpgkey"), `${LIVE}/keys.asc`);
	});

	it("checks the signature on the index as well as on each package", () => {
		assert.equal(setting("gpgcheck"), "1");
		assert.equal(setting("repo_gpgcheck"), "1");
	});

	it("refreshes on zypper, which otherwise never looks for an update on its own", () => {
		assert.equal(setting("autorefresh"), "1");
	});
});
