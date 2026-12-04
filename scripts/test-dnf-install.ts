#!/usr/bin/env node
// End-to-end test of the published RPM repository: install Bramble the way a user does, with dnf
// and with zypper, in containers that have never seen it. The APT counterpart is
// test-apt-install.ts.
//
// Usage:
//   pnpm run test:dnf                          fedora:latest and opensuse/tumbleweed
//   pnpm run test:dnf opensuse/leap:15.6 ...   specific images
//
// It tests the LIVE repository by default, because the failure it exists to catch is a publish that
// went wrong. BRAMBLE_REPO_BASE (and BRAMBLE_DOCKER_NETWORK, to reach it) point it at a copy that
// is not live yet.

import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dockerProblem } from "./docker-available.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = "e2e/dnf/install-test.sh";

const DEFAULT_IMAGES = ["fedora:latest", "opensuse/tumbleweed"];

const images = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const targets = images.length > 0 ? images : DEFAULT_IMAGES;

const dockerIssue = dockerProblem();
if (dockerIssue) {
	console.error(dockerIssue);
	process.exit(1);
}

const base = process.env.BRAMBLE_REPO_BASE;
const network = process.env.BRAMBLE_DOCKER_NETWORK;

const failed: string[] = [];
for (const image of targets) {
	console.log(`\n\x1b[1m### ${image}\x1b[0m`);
	try {
		execFileSync(
			"docker",
			[
				"run",
				"--rm",
				...(network ? ["--network", network] : []),
				...(base ? ["-e", `BRAMBLE_REPO_BASE=${base}`] : []),
				// Mounted rather than copied in, on stock images, so this tests the repository rather
				// than any image of ours.
				"-v",
				`${ROOT}/${SCRIPT}:/install-test.sh:ro`,
				image,
				"bash",
				"/install-test.sh",
				image,
			],
			{ stdio: "inherit", cwd: ROOT },
		);
	} catch {
		failed.push(image);
	}
}

console.log("");
if (failed.length > 0) {
	console.error(`\x1b[1;31mFAILED\x1b[0m on: ${failed.join(", ")}`);
	process.exit(1);
}
console.log(`\x1b[1;32mAll passed\x1b[0m: ${targets.join(", ")}`);
