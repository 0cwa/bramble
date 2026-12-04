// node --test scripts/r2.test.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rcloneEnv } from "./r2.ts";

describe("rcloneEnv", () => {
	it("configures an `r2:` remote from the account's credentials", () => {
		const env = rcloneEnv({
			R2_ACCOUNT_ID: "acct",
			R2_ACCESS_KEY_ID: "id",
			R2_SECRET_ACCESS_KEY: "secret",
		});
		assert.equal(env.RCLONE_CONFIG_R2_TYPE, "s3");
		assert.equal(env.RCLONE_CONFIG_R2_PROVIDER, "Cloudflare");
		assert.equal(env.RCLONE_CONFIG_R2_ACCESS_KEY_ID, "id");
		assert.equal(env.RCLONE_CONFIG_R2_SECRET_ACCESS_KEY, "secret");
		assert.equal(env.RCLONE_CONFIG_R2_ENDPOINT, "https://acct.r2.cloudflarestorage.com");
	});

	it("refuses to run with a credential missing", () => {
		assert.throws(
			() => rcloneEnv({ R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "id" }),
			/R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set/,
		);
	});
});
