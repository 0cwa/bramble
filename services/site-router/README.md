# Site router

A Cloudflare Worker that will answer `bramble.sh` and `www.bramble.sh`. It sends the app side's
paths (help, account, legal pages, and everything the apps call, listed in `APP_PATHS` in
`src/index.ts`) to the `bramble-website` Pages project built from this repository's `website/`,
and everything else to the marketing pages, built from a private repository. Every URL stays as it
was. Why, and the order of the cutover: docs/website-split.md.

It's deployed by hand from a checkout of `main`, logged in to wrangler as the Flythenimbus account.
Unlike the mailbox and the relay, it isn't part of docs/hosted-service-transparency.md yet (the
design doc says why that's acceptable for now). Until the cutover its `wrangler.jsonc` claims no
address, so a deploy can't touch the live site. The `test` environment answers only
`site-test.bramble.sh`, for the rehearsal.

```sh
pnpm --filter @vault/signaling-relay exec wrangler deploy --config ../../site-router/wrangler.jsonc --env test
```

Tests: `node --test services/site-router/src/*.test.ts` (part of `pnpm test:scripts`).
