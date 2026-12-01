# Hosted mailbox transparency

The hosted mailbox (`mailbox.bramble.sh`) runs on Cloudflare Workers, and nothing there can prove
to an outsider which code a Worker runs: Cloudflare offers no attestation for it. So the claim
that it runs this repository's code, and nothing else sees its requests, is made checkable
instead. Every deploy comes from one workflow, from `main`, with the commit on record. Once an
hour a public check rebuilds the live commit, compares the build with what Cloudflare says it is
serving, looks for anything else on the account that could see the mailbox's requests, and reads
Cloudflare's audit log for changes made any other way. When anything differs, the check fails in
public.

It detects; it does not prevent. And Cloudflare stays trusted: see "What it does not cover".

**Status:** built 2026-12-01. Neither workflow has run yet: both wait for the tokens in "Setting it
up". Until the first deploy through the workflow, the check fails, because the version live now
was deployed by hand and names no commit. Its code is nonetheless the build of `86c3012d`, byte for
byte (`index.js` SHA-256 `c40488c7…`), checked by hand the same way.

## What is at stake

The mailbox is built to be distrusted (docs/mailbox-service.md, "Trust model"). Changed code still
could not read an entry or a file, forge a message or add a member. What rests on trust is its
handling of metadata: which mailboxes exist, the size and time of each message, which device
collected what, and the promise to store no IP address. A changed Worker could store more, keep it
longer, or tie it to an account. Those are the promises this makes checkable.

## How a deploy works

`.github/workflows/mailbox-deploy.yml`, dispatched on `main`:

1. waits for CI to pass on the commit (`release-tested.yml`, as every release does);
2. builds the Worker the way `wrangler deploy` does (`wrangler deploy --dry-run --outdir`);
3. after the `mailbox-deploy` environment's one approval: refuses any token but the deploy token,
   builds again (no cache), attests the bundle's provenance (a GitHub attestation, so the digest is
   also in Sigstore's public log), applies D1 migrations, and deploys with the commit as the
   version's tag and the run as its message;
4. reads back what Cloudflare now serves and requires it to be the attested bundle.

The build is reproducible. Builds in two checkouts on a Mac, and in a clean Linux container that
installed only the mailbox's dependencies, gave the same `index.js`. Only the source map's paths
differ, and `wrangler deploy` rewrites them relative to the project as it uploads.

## The hourly check

`scripts/mailbox-watch.ts`, run every hour by `.github/workflows/mailbox-watch.yml` with a
read-only token. It keeps no state, and fails if any of the following is not so.

**The code**

- One version serves every request; none is being rolled out beside it.
- That version is tagged with a commit, and the commit is on `main`.
- The code Cloudflare returns for it is the build of that commit, byte for byte. The check fetches
  the commit, installs the mailbox's dependencies from its lockfile, builds, and compares
  `index.js`, and the source map in everything but its paths.

**The setup**, against `wrangler.jsonc` at that commit

- The bindings: the same D1 database, R2 bucket, rate limits, variables and secret names, and no
  other binding.
- The compatibility date and flags, and the cron.
- Nothing that receives its requests: no Tail Worker, Logpush off for the Worker, invocation logs
  and traces off (both record the URL, and the URL holds the mailbox id), Workers Logs as configured.
- `mailbox.bramble.sh` is this Worker's custom domain and no other's; no Workers route covers it;
  the Worker answers at no other address, `workers.dev` and preview URLs included.
- A key in `wrangler.jsonc` the check doesn't compare is itself a failure, so a new setting can't
  pass unexamined.

**The account**

- `bramble.sh` is on the Free plan, which has no Snippets, Instant Logs or Logpush of its requests,
  so nothing outside the Worker can log or rewrite them. The Worker's own Logpush is off (above),
  so no account-level job receives its events either. On any other plan the check fails until it
  lists those features too. (It reads the plan instead of listing Logpush jobs because listing them
  takes a token that can also create them.)
- In the audit log for the last 25 hours, nothing that reaches the mailbox was changed except by
  the deploy token during a `mailbox-deploy.yml` run. What reaches the mailbox: the Worker (code,
  settings, secrets, deployments, live tails), its D1 database (a query run there directly reads the
  stored metadata without going through the code), its R2 bucket, its address, any Logpush job, and
  `bramble.sh`'s rules, Snippets and Workers routes (a rule meant for the website can act on the
  mailbox's requests too). Views are skipped, except views of the stored data; so are changes
  Cloudflare's own systems make. Changes by Cloudflare staff are reported.

A change outside the workflow stays in the report for 25 hours of runs, even if it was undone at
once. Each is listed by time, kind of actor and API path. The report never names a person, an
address or the account.

**The reports** are the run summaries at
<https://github.com/bramble-sh/bramble/actions/workflows/mailbox-watch.yml>. The check needs a
token to Cloudflare's API for this account, so it runs here rather than on your machine. Its code
is in this repository, and a change to it is a public commit like any other.

**Checking a build yourself.** Each report gives the live `index.js` SHA-256 and its commit. From a
clone at that commit:

```sh
pnpm install --frozen-lockfile --filter "bramble-mailbox-server..."
node scripts/mailbox-watch.ts --build out    # prints index.js's SHA-256
gh attestation verify out/index.js --repo bramble-sh/bramble \
  --signer-workflow bramble-sh/bramble/.github/workflows/mailbox-deploy.yml
```

The first shows the commit builds to the reported code; the second, that `mailbox-deploy.yml` built
and attested exactly that file.

## What it does not cover

- **Cloudflare.** It runs the code, terminates TLS, sees every address, and answers the API the
  check asks. Nothing here proves the code it reports is the code it runs, and nothing can catch
  what it does without logging.
- **It detects; it does not prevent.** The apps don't refuse a mailbox that fails the check. A
  changed Worker could serve for up to an hour before a report fails.
- **Only what is listed.** The check reads the things above and nothing else on the account. A way
  to reach the mailbox's requests that isn't on the list is a gap; when one is found, it goes on
  the list.
- **R2's S3 API.** Reading the bodies through it is not in the audit log (creating the key to do it
  is). The bodies are ciphertext.
- **Billing** is a separate, closed-source Worker. The mailbox's code, checked here, decides what
  billing can do through the `Accounts` RPC: open an account, find one by its number, credit,
  freeze and delete. What billing does with that is outside this.
- **The relay** (`relay.bramble.sh`) isn't covered yet.

## If the check fails

1. **A deploy is under way, or failed partway.** The next good deploy clears a code or setup
   mismatch; say so publicly if the report stays red.
2. **A change was made by hand** (an emergency fix, a query on the database): say publicly what it
   was and why, then deploy through the workflow. The audit entries stay in the report for a day.
3. **"couldn't check …"**: the token or an API changed. Fix the check.
4. **Anything else**: assume someone other than the maintainer changed the account. Rotate the
   tokens, say so publicly, and find out how.

## Setting it up

Two account-owned API tokens (Manage Account > Account API Tokens). The audit log records an
account-owned token as the account, with the token's id, which is how the check tells a deploy
from a person.

| Token | Secret | Permissions |
|-------|--------|-------------|
| Deploy | `MAILBOX_DEPLOY_TOKEN` in the `mailbox-deploy` environment (required reviewer, `main` only) | Account: Workers Scripts Edit, D1 Edit. Zone `bramble.sh`: Workers Routes Edit, Zone Read |
| Watch | `MAILBOX_WATCH_TOKEN`, a repository secret | Account: Workers Scripts Read, Account Settings Read (the audit log). Zone `bramble.sh`: Zone Read, Workers Routes Read |

The watch token can change nothing, and leaves out Workers Tail Read: a tail streams live requests. Both jobs take the account
id from the existing `CLOUDFLARE_ACCOUNT_ID` repository secret.

Then put the deploy token's id in `DEPLOY_TOKEN_ID` in `scripts/mailbox-watch.ts`:

```sh
CLOUDFLARE_API_TOKEN=<deploy token> CLOUDFLARE_ACCOUNT_ID=<account id> \
  node scripts/mailbox-watch.ts --token-id
```

Create the environment, with its reviewer, before the workflow first runs: a run creates a
missing environment without one.
