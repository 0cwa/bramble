# Site router

A Cloudflare Worker that answers `bramble.sh` and `www.bramble.sh`. It sends the app side's
paths (help, account, legal pages, and everything the apps call, listed in `APP_PATHS` in
`src/index.ts`) to the `bramble-website` Pages project built from this repository's `website/`,
and everything else to the marketing pages, built from a private repository. Every URL stays as it
was. Why, and the order of the cutover: docs/website-split.md.

It's a hosted service like the mailbox and the relay (docs/hosted-service-transparency.md): it is
deployed only by `service-deploy.yml` from `main` (`service=site-router`), and checked every hour by
`service-watch.yml`. Never deploy it by hand: the check reports any change made outside the
workflow, for 25 hours.

To undo a change, revert it on `main` and deploy through the workflow again. The marketing pages no
longer exist on the app side, so there is no quick switch back to a single site.

Tests: `node --test services/site-router/src/*.test.ts` (part of `pnpm test:scripts`).
