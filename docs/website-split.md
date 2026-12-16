# Splitting the website: app side here, marketing pages private

Status: done. Since 2026-12-16 00:25 UTC, `bramble.sh` and `www.bramble.sh` are answered by the
router, the marketing pages by bramble-sh/website's `bramble-marketing` project, and `website/` here
holds only the app side (step 5). Left open: the router isn't part of the hosted-service checks.

## Why

This repo should be about the app. The marketing pages (home, /mailbox, /donate, /ethos and the
blog) move to a private repo, `bramble-sh/website`. Everything the apps depend on stays
here: the help center, the account page, the legal pages, and the endpoints that shipped apps call.

## Goals

- Every URL stays exactly as it is today. Nothing changes for visitors, shipped apps, App Store
  listings, help links or search engines.
- The update channel (`/desktop/latest.json`) and everything else the apps call is served from
  this repo, through code that's in this repo, so anyone can check where it comes from
  ([update-transparency.md](update-transparency.md)).
- Release gates and `?ff=` flags keep working on both halves.

## Non-goals

- No subdomains. `docs.bramble.sh` and `account.bramble.sh` were considered and dropped: a router
  keeps every URL as is.
- No redesign, no copy changes, no move from Pages to Workers static assets for the two sites.

## Anti-goals

- A shipped app that can't reach its update check, what's-new link, account page or the iOS
  passkey file, even for a minute. The cutover order below exists to prevent this.
- A deploy from this repo that removes the marketing pages from bramble.sh before the router
  serves them from the private site.

## Approaches considered

1. **A router Worker owns `bramble.sh` and `www` (chosen).** It sends the app paths to the
   existing Pages project built from this repo, and everything else to a new Pages project built
   from the private repo. About 14,000 requests a day (week of 2026-12-08, sampled), so about
   420,000 a month. The account is on Workers Paid (US$5 a month, already paid for the mailbox
   and relay), which includes 10 million a month.
2. **Worker routes on the app paths only, in front of the marketing site's Pages domain.** Fewer
   Worker requests (about 2,700 a day), but Cloudflare doesn't document whether a route beats a
   Pages custom domain on the same hostname, and older reports say it returns 404s.
3. **The private site routes app paths itself** (a Worker with static assets and a service
   binding). Dropped: the routing for the update channel would live in closed code.

Subdomains with redirects from the old paths were dropped earlier: the mobile update check is a
cross-origin fetch, so redirects would need CORS headers, and every URL in shipped apps would
depend on redirects forever.

## What goes where

| This repo (`website/`, Pages project `bramble-website`) | Private repo (new Pages project `bramble-marketing`) |
|---|---|
| `/docs/**`, `/account/**`, `/privacy`, `/support`, `/transparency`, `/audit`, `/code-signing` | `/`, `/mailbox`, `/donate`, `/ethos` |
| `functions/**`: `/ios/*`, `/android/*`, `/whats-new/*`, `/api/*`, `/latest/*` | `/blog/**`, `/rss.xml`, `/blog/releases.json` |
| `/desktop/*` (the static `public/desktop/latest.json`), `public/.well-known/**`, `public/diagnose-linux.sh` | `public/qr/`, `public/blog-media/`, `public/funding.json` |
| | favicon, icons, `site.webmanifest`, `robots.txt` |
| the router, `services/site-router/` | |

`/support` stays here with `/privacy` because the App Store listing points at both.

Anything not on the app list goes to the private site. Today there is no `404.html`, so Pages
answers any unknown path, `/docs/<old-article>` included, with the home page. To keep that, when
the app side answers a `GET` or `HEAD` with 404, the router asks the private site for the same path
and returns its answer.

### Asset folders

Both builds emit hashed assets. Astro puts them in `/_astro/` by default, so the router couldn't tell
whose a file is. This repo's build sets `build.assets: "_app"` and the router sends `/_app/*`
here. The private build keeps `/_astro/`.

### Shared pieces: `packages/site`

Both halves use the same Layout, Header, Footer, LegalLayout, Starwind components, `consts`,
`pricing`, styles, `doc-gates` and the `<Since>`, `<Until>` and `<Rollout>` components. Visitors move
between the halves on one domain, so these must not drift. They move into a new workspace package,
`packages/site`, used by `website/` here and by the private repo. The app side (`privacy.astro`,
`DocsLayout`) only needs `formatPostDate` from `posts.ts`, so that function moves into the package
and `posts.ts` goes private. The shared Footer reads `latest.json` too, not just the download box.

The private repo sits next to this one (`~/Code/bramble/bramble-website` beside
`~/Code/bramble/bramble-main`) and uses `@vault/theme` and `@vault/site` from the sibling
checkout. Its CI checks this repo out next to it, with full history (see gates).

## The router

`services/site-router/`, a Worker with `bramble.sh` and `www.bramble.sh` as custom domains. It
holds one list of app path prefixes and forwards each request to one of two `pages.dev` hosts,
keeping the method, headers and body, and passing the response back unchanged. `www` is served the
same as the apex, as today (its pages already declare the apex as canonical).

It is deployed by hand with `wrangler deploy` from a checkout of `main`, logged in as the
Flythenimbus account (owner's choice, 2026-12-15). So unlike the mailbox and the relay
([hosted-service-transparency.md](hosted-service-transparency.md)), nothing checks that the live
router is this repo's code. Two things weigh against that being urgent: the Pages projects behind it
aren't checked either, and a desktop update installs only with Sigsum proofs
([update-transparency.md](update-transparency.md)), so a changed manifest can hold an update back
but not install an unlogged build. Joining the transparency setup later means `service-deploy.yml`,
a `service-watch.yml` job and a row on /transparency. It can't share the website's Cloudflare
token: the hourly check relies on only the deploy token being able to write to Workers.

Things the router must get right:
- Pages Functions build absolute URLs from `request.url` (`/whats-new` sets `Location` from it).
  Behind the router they'd see a `pages.dev` host. The router rewrites a `Location` header that
  points at either `pages.dev` host back to the visitor's host, and functions prefer relative
  locations.
- The `pages.dev` hosts stay reachable directly. Both projects send `X-Robots-Tag: noindex` on
  their `pages.dev` hostnames so search engines index only `bramble.sh`, and the router removes
  `X-Robots-Tag` from what it passes back (no page sets it today), or `bramble.sh` would be
  de-indexed too.
- `service-watch.yml` reports changes made outside its workflow that reach the mailbox or the
  relay, `bramble.sh`'s Workers routes among them. The router uses custom domains, not routes,
  and takes only `bramble.sh` and `www`. After its first deploy, read the next watch report to
  confirm it raised nothing.
- Tests: every path in the table above routes to the right side, unknown paths go to the private
  site, and a `Location` rewrite works.

## Feature flags (`?ff=`)

Flags live in the tab's sessionStorage, and behind the router both halves share one origin, so a
flag set on either side reaches the other. Today `Layout.astro` keeps only the names its own build
knows when `?ff=` is given, so a private-only flag set on an app page would be dropped. It changes
to keep every name given, and each build acts only on the names it knows. Each half keeps its own
list, so flags for unreleased marketing pages don't appear in this repo.

## Release gates

- **This repo:** unchanged.
- **Private repo:** its gates name commits in this repo. `releaseTagsContaining` already takes a
  folder; `gateStatus` and the components gain the same, and the private build points them at the
  sibling `bramble-main` checkout. It still refuses a shallow clone or an unknown commit.
- **Flipping after a release:** every `deploy-website.yml` run here also starts the private site's
  deploy. That covers releases cut by workflow, desktop releases cut locally (their `latest.json`
  commit is a push that runs `deploy-website.yml`), and changes to `packages/site` or
  `packages/theme`. How it starts the private deploy: see "The release App".
- **Rebases:** `pnpm docs:gates` and `--fix` take extra folders to scan, so one run covers the
  private repo too. The private repo gets the same pre-push hook, reading this repo's history.

## Download links

The home page's download box and the shared Footer read `latest.json` at build time for
version-named download links. The private build reads it from the sibling checkout. Today the
links change in the same deploy as `latest.json`. After the split they change one deploy later,
started by the same `deploy-website.yml` run, so a few minutes after the manifest.

## Blog and release notes

The blog goes private.
- `scripts/publish-release-notes.ts` commits the post to `bramble-sh/website` instead of
  here, at `src/content/blog/whats-new-<day>.md`, with a release App token for that repo (see
  "The release App").
- `/whats-new` (here) reads `/blog/releases.json` from the private project's `pages.dev` host
  instead of its own assets. On failure it already falls back to the GitHub releases page.

## The release App

`bramble-release-bot` (owner's choice) is installed on `bramble-sh/website` too, with the same
single permission, contents write. It commits the release-notes post there, and
`deploy-website.yml` starts the private deploy with `repository_dispatch`, which needs only
contents write. The private repo's deploy workflow listens for that event. `docs/ci-releases.md`
changes from "installed only on this repository" to both repositories. As a consequence, any
workflow here that can read `RELEASE_APP_PRIVATE_KEY` can also write to the private repo, and so
change what the marketing pages on `bramble.sh` serve.

## Cutover order

Each step leaves bramble.sh fully working.

1. **This repo, no visible change:** `packages/site`, the flag change, `doc-gates` folder option
   and `docs:gates` extra folders, `build.assets: "_app"`, `noindex` on `pages.dev`, the router
   with its tests (not deployed). The live site still serves everything, as before.
2. **Private repo, local:** `git subtree split --prefix=website` into
   `~/Code/bramble/bramble-website` (keeps the history of `website/`), prune it to the private
   pages, wire the sibling packages, build, and deploy to the new `bramble-marketing` project
   (`pages.dev` only).
3. **Router on a test hostname:** deploy it on a spare subdomain, with app paths going to
   `bramble-website` (still the full site) and the rest to `bramble-marketing`. Check every row
   of the table, CORS headers on the app endpoints, the iOS passkey file and `/_app` versus `/_astro`
   assets.
4. **Switch the domain (owner's OK):** move `bramble.sh` and `www` from the `bramble-website`
   Pages project to the router. Rehearse it first on the spare hostname from step 3, set up as a
   Pages custom domain the way `bramble.sh` is, so the exact switch (including whether Cloudflare
   can replace the DNS record in one step) is known before it touches `bramble.sh`. If it can't
   be done without a gap, the owner picks the time. Then run a real update check on desktop, iOS
   and Android, and open what's new and the account page. Rollback: move the domains back to the
   Pages project, which still serves the full site until step 5.
   How it went: Cloudflare won't let a Worker take over a hostname whose DNS record Pages manages,
   even with wrangler's override, so each domain is removed from the Pages project's Custom
   domains page first, which deletes its record. A script watching the Pages project's domain list
   attached each hostname to the router through the Workers domains API within a second. Each
   hostname gave about one second of 522s, and Cloudflare's nameserver was never seen without an
   address. The rehearsal, attaching with `wrangler deploy` instead, took 5 seconds and left about
   5 seconds without a DNS record (cached by resolvers for up to 30 minutes, the zone's SOA
   minimum). Rollback: `services/site-router/README.md`.
5. **Prune this repo:** delete the private pages from `website/`, point the release-notes publish
   at the private repo, add the dispatch to `deploy-website.yml`. Safe now: `bramble-website` only
   receives app paths.
6. **Docs and tooling:** `website/README.md`, CONTRIBUTING (`pnpm run dev` no longer starts the
   marketing pages), the help-docs and release skills.

## Sandbox

`deploy:sandbox` stays on the app side, at `sandbox.bramble-website-chc.pages.dev`, because the
sandbox apps open `/account` there and billing's sandbox trusts that origin. After the prune it no
longer has the home page or the other marketing pages, so its header links to them go nowhere.
That's acceptable for what it's for: testing account and billing flows. The private repo gets its
own sandbox branch for flagged marketing pages.

## What only the owner can do

- Say when to push the private repo (`bramble-sh/website`, created 2026-12-15).
- Install `bramble-release-bot` on it (see "The release App").
- Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to its secrets.
- `wrangler login` as the Flythenimbus account, if the cached login has expired.
- OK the domain switch in step 4, and remove the old DNS records if Cloudflare refuses to add the
  router's custom domain while they exist.

## Left to the builder

- How the private repo resolves the sibling packages (`link:`, a workspace entry, or `file:`), as
  long as a clean CI checkout builds.
- Whether each half keeps its own copy of the SVG-labelling middleware or the package exports it.
- The exact `_headers` split, keeping today's rules for each path.
- Local dev: running both halves and the router together, or each half alone.
