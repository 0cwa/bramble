// The R2 bucket behind apt.bramble.sh, shared by the APT and DNF publishers (scripts/publish-apt.ts,
// scripts/publish-dnf.ts). See docs/apt-releases.md, "Hosting".

export const BUCKET = "bramble-apt";
export const LIVE = "https://apt.bramble.sh";

/**
 * rclone configured from the environment, so there is no rclone.conf to keep in sync with
 * .env.local and no credential written to disk by a release.
 */
export function rcloneEnv(env: NodeJS.ProcessEnv): Record<string, string> {
	const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = env;
	if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
		throw new Error(
			"R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set (.env.local).",
		);
	}
	return {
		RCLONE_CONFIG_R2_TYPE: "s3",
		RCLONE_CONFIG_R2_PROVIDER: "Cloudflare",
		RCLONE_CONFIG_R2_ACCESS_KEY_ID: R2_ACCESS_KEY_ID,
		RCLONE_CONFIG_R2_SECRET_ACCESS_KEY: R2_SECRET_ACCESS_KEY,
		RCLONE_CONFIG_R2_ENDPOINT: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
		// R2 ignores ACLs, and rclone sends one unless told not to, which some S3 gateways reject.
		RCLONE_CONFIG_R2_NO_CHECK_BUCKET: "true",
	};
}

/**
 * Flags every transfer needs, for one reason: R2 answers 501 NotImplemented to operations rclone
 * performs by default against S3.
 *
 * Without these, every upload fails its first attempt and succeeds on the retry, which works but
 * fills a release log with nine errors and an "Attempt 2/3 succeeded", and a log that always
 * carries errors is a log nobody reads when there is a real one.
 *
 * `--checksum` compares by hash instead of size-and-modtime, so rclone never needs to SET a
 * modtime afterwards (which it does through a server-side copy that R2 rejects). `--s3-no-head`
 * drops the HEAD-after-upload that rclone otherwise does to confirm what it just wrote.
 */
export const RCLONE = ["--checksum", "--s3-no-head", "--s3-no-check-bucket", "--progress"];

/**
 * Purge the edge copies of what just changed.
 *
 * APT's `/pool/*` is cached for a month, on the reasoning that a filename carries its version and so
 * never changes content. That holds for a real release and fails the moment a version is
 * re-published: the index demands the new hash while the edge still serves the old bytes, and apt
 * stops with a checksum mismatch that looks like corruption. `/dists/*` bypasses cache. Nothing
 * under `/rpm/` has a rule, so the DNF publisher purges only in case a default ever caches it.
 *
 * Optional, because it needs a Cloudflare token this repository does not otherwise use. Skipped
 * loudly rather than silently: a stale edge is not something to discover from a user.
 */
export async function purgeEdge(files: string[]): Promise<void> {
	const zone = process.env.CF_ZONE_ID;
	const token = process.env.CF_CACHE_PURGE_TOKEN;
	if (!zone || !token) {
		console.log(
			"\nnote: CF_ZONE_ID / CF_CACHE_PURGE_TOKEN not set, so the edge cache was not purged.\n" +
				"      Fine for a version that has never been published. If you re-published one, purge\n" +
				"      these by hand or clients will fetch the old bytes for up to a month:",
		);
		for (const f of files) console.log(`        ${f}`);
		return;
	}
	const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify({ files }),
	});
	const body = (await res.json()) as { success?: boolean; errors?: unknown };
	if (!res.ok || !body.success) {
		console.error(`cache purge failed: ${res.status} ${JSON.stringify(body.errors ?? body)}`);
		process.exit(1);
	}
	console.log(`purged ${files.length} edge object(s)`);
}
