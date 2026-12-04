#!/usr/bin/env node
// Check the live RPM repository the way dnf will: repomd.xml verifies against the published key,
// the primary index matches it, and every package the index names is actually there. Run by
// apt-release.yml after publishing. The APT counterpart is verify-apt-repository.sh.
//
// It runs against the live URL, so it also catches a half-finished upload.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { primaryPackages, repomdData } from "./dnf-index.ts";
import { LIVE } from "./r2.ts";

const fail = (message: string): never => {
	console.error(`::error::${message}`);
	process.exit(1);
};

const get = async (url: string): Promise<Buffer> => {
	const res = await fetch(url);
	if (!res.ok) fail(`${url} is ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
};

const work = mkdtempSync(join(tmpdir(), "bramble-dnf-verify-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

execFileSync("gpg", ["--batch", "--yes", "--dearmor", "-o", join(work, "keyring.gpg")], {
	input: await get(`${LIVE}/keys.asc`),
});
const repomd = await get(`${LIVE}/rpm/repodata/repomd.xml`);
writeFileSync(join(work, "repomd.xml"), repomd);
writeFileSync(join(work, "repomd.xml.asc"), await get(`${LIVE}/rpm/repodata/repomd.xml.asc`));
const check = spawnSync(
	"gpgv",
	["--keyring", join(work, "keyring.gpg"), join(work, "repomd.xml.asc"), join(work, "repomd.xml")],
	{ encoding: "utf8" },
);
if (check.status !== 0) fail(`repomd.xml does not verify against keys.asc:\n${check.stderr}`);
console.log("ok: repomd.xml verifies");

const primary = repomdData(repomd.toString("utf8"), "primary");
const index = await get(`${LIVE}/rpm/${primary.path}`);
if (createHash("sha256").update(index).digest("hex") !== primary.sha256)
	fail(`${primary.path} does not match repomd.xml`);
console.log(`ok: ${primary.path}`);

const packages = primaryPackages(gunzipSync(index).toString("utf8"));
if (packages.length === 0) fail("the primary index names no packages");
for (const pkg of packages) {
	const res = await fetch(`${LIVE}/rpm/${pkg.path}`, { method: "HEAD" });
	if (res.status !== 200) fail(`${pkg.path} is ${res.status}`);
	console.log(`ok: ${pkg.path}`);
}

// What a new user fetches first, so a failed upload of it is a repository nobody can add.
const committed = readFileSync(new URL("../clients/desktop/rpm/bramble.repo", import.meta.url));
if (!(await get(`${LIVE}/rpm/bramble.repo`)).equals(committed))
	fail("the published bramble.repo differs from clients/desktop/rpm/bramble.repo");
console.log("ok: bramble.repo");
