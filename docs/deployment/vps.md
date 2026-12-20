# Runbook: Deploy to a VPS

> **Engine change (#482).** Since CLI 1.10 `kvox deploy` runs on the platform's
> engine (`@marinoscar/platform-cli`); the `apps/cli/src/deploy/**` files named
> below were deleted, and this runbook was written for the engine they held. The
> commands and flags in it still work, except the ones listed in
> [Flags and commands that changed in 1.10](../../apps/cli/README.md#flags-and-commands-that-changed-in-110)
> (`install --fresh`, `--no-ipv6`, `doctor --skip-proxy`, `uninstall --keep-env`
> and `--certs` are refused; `--skip-github` is ignored; `uninstall` still needs
> `--confirm <name>`). Where a paragraph below contradicts that table, the table
> is right. Section 11.1 and the certificate sections have been updated.

This runbook covers taking a single Ubuntu or Debian VPS from nothing to a
running, migrated, seeded, HTTPS-served deployment of this application using
`kvox deploy`, and keeping it current afterward. It is the operator-facing
companion to [`docs/specs/vps-deploy.md`](../specs/vps-deploy.md): that
document explains why `kvox deploy` is built the way it is (why the CLI never
dials out over SSH, why TLS is terminated by a shared container proxy instead
of per-app, why there is no `db` service, what was rejected and why — §18 in
particular is what corrected the original design against a real server); this
one tells you what to actually run, in order, on a real box. Read the spec
first if something here doesn't make sense — it almost certainly has the
"why."

The server is operated as `root`; every command below is written for a root
shell and none of them use `sudo`. Nothing in this runbook is ever edited by
hand in a text editor — every file `kvox deploy` writes (the `.env`, the
vhost, the cron entry) is written by the CLI, and the one place you type
values is the wizard's own prompts.

Source of truth for every claim below:

- `apps/cli/src/deploy/layout.ts` — the app-folder layout, `--apps-root`/
  `--name`/`--root`, and why two apps on one box need separate compose
  project names.
- `apps/cli/src/deploy/checks/` — the ~33 doctor checks (`host.ts`,
  `github.ts`, `database.ts`, `dns.ts`, `tls.ts`), run standalone by `doctor`
  and as the required-only preflight of `install`/`update`.
- `apps/cli/src/deploy/wizard/steps.ts` — the install wizard's steps, in the
  order the CLI and the TUI both render them.
- `apps/cli/src/deploy/install.ts` / `update.ts` / `uninstall.ts` — the
  install, update and removal pipelines; `teardown.ts` holds the two helpers
  `uninstall` and `install --fresh` share (backing up the `.env`, discarding
  the local state).
- `apps/cli/src/deploy/proxy.ts` — the shared, containerized reverse proxy:
  vhost rendering, `docker run certbot/certbot` issuance, `docker exec`
  validate/reload, and the ACME self-probe.
- `apps/cli/src/deploy/deploy-info.ts` and
  `apps/api/src/platform/about/deploy-extras.ts` (with the platform About reader
  in `@marinoscar/platform-api/host`) — the deployment record the CLI
  writes and the API reads; the full schema is
  [`docs/specs/vps-deploy.md` §19](../specs/vps-deploy.md#19-the-deploy-infoinfojson-schema).
- `apps/cli/bootstrap-vps.sh` — the fresh-server bootstrap script.
- `apps/cli/README.md`, section
  ["Deploying to a server"](../../apps/cli/README.md#deploying-to-a-server) —
  the full command and flag reference this runbook assumes you have open
  alongside it; this runbook does not repeat every flag.
- `.github/workflows/deploy-e2e.yml` — the **Deploy end-to-end (issue #118)**
  CI job, described in "What backs these claims" below.

## What backs these claims

The full pipeline is exercised by CI on every change that touches it: the
**Deploy end-to-end (issue #118)** workflow
(`.github/workflows/deploy-e2e.yml`) runs `kvox deploy install`,
`kvox deploy update --check` (this app's own, see the README) and `kvox deploy update` against a real Docker
daemon and a real PostgreSQL service container, with `--skip-proxy` (a CI
runner has no public DNS to prove routing against, so the proxy/certificate
half is out of scope for that job specifically — the vhost rendering has its
own snapshot test instead). It runs on every pull request and push touching
`apps/cli/src/deploy/**`, `infra/compose/**` or the API/web Dockerfiles, and
nightly. Treat a real install's first run on a new box as the first exercise
of the proxy/certificate half specifically, and lean on `doctor` and
`--staging` (section 8) accordingly.

---

## 1. Prerequisites

`kvox deploy doctor` checks all of the following, and running it is the
intended first step — before you've written a line of configuration, before
you've touched the shared proxy, before anything. Don't hand-verify this list
yourself; let doctor do it, and fix whatever it reports.

- An Ubuntu or Debian VPS you operate as `root` (directly, or over SSH with
  root access).
- Docker Engine, with the **Compose v2 plugin** (`docker compose`, not the
  standalone `docker-compose` v1 binary — see the troubleshooting table).
- The `devnet` external Docker network. `install` creates it for you if it's
  missing (`docker network create devnet`); nothing else needs it created by
  hand.
- git and Node.js **>= 20** on the server, to clone the repository and build
  `kvox`. The bootstrap script (section 2) installs both if they're missing.
- The **GitHub CLI** (`gh`), installed and logged in
  (`gh auth login --hostname github.com --git-protocol https`). `install`/
  `update` clone and fetch over HTTPS using `gh`'s own stored token — there
  is no SSH key or deploy token anywhere in this pipeline. A remote that
  isn't on `github.com` skips this requirement and uses plain git.
- A shared reverse proxy container at `/opt/infra/proxy`, with
  `nginx/conf.d` and its ACME `webroot/` both writable. If this is the first
  app ever deployed to this box, `install` bootstraps it for you; if a
  different app got there first, it already exists and `install` reuses it.
  There is no host nginx and no host certbot anywhere in this pipeline —
  only `docker exec`/`docker run` against that container (section 8).
- A DNS **A record** for your domain, already pointing at this server's
  public IP, before you run `install` — the certificate can't be issued
  otherwise, and a failed issuance spends real rate-limit budget (section
  8).
- An **external PostgreSQL** server, reachable from this server, that you
  control the credentials for. This application ships no `db` service —
  `base.compose.yml` deliberately has none — so you are responsible for
  standing one up (managed or self-hosted) before you install. The
  **database itself** is no longer a hard prerequisite the way the server is:
  if it doesn't exist yet, the install wizard's Database step now offers to
  run `CREATE DATABASE` for you, against the same credentials, once they've
  authenticated (section 3.2). That only works when the supplied role may
  create databases — a managed provider that denies it is the ordinary case,
  not a failure of this feature — so creating the database yourself first, or
  granting `CREATEDB`, remains the safer default if you'd rather not depend on
  it.
- The **`vector` extension (pgvector)** available on that server — see
  section 3.1. Doctor reports it as `pgvector available`, and it is a
  *required* check, because the migration that creates the semantic-search
  tables cannot run without it.
- Google OAuth credentials whose **redirect URI matches
  `https://<domain>/api/auth/google/callback`** — the exact domain you're
  about to deploy under. The wizard prints this exact URI when it asks for
  the credentials, so you never have to derive it yourself.

```bash
kvox deploy doctor
kvox deploy doctor --domain app.example.com
```

Nothing is installed, written, or started by `doctor` — it's read-only, so
it's safe to run against a production server at any time, not just before a
first install. Run it plain first; add `--domain` once you know what domain
you're deploying to, which turns on the DNS and certificate checks.

## 2. Fresh server in three commands

For a brand-new box, [`bootstrap-vps.sh`](../../apps/cli/bootstrap-vps.sh)
does everything up through a first `doctor` run and opens the interactive
menu. From a fresh root shell on an Ubuntu or Debian server that already has
Docker:

```bash
gh auth login --hostname github.com --git-protocol https
gh repo view <owner>/<repo> --json name && curl -fsSL "$(gh api repos/<owner>/<repo>/contents/apps/cli/bootstrap-vps.sh --jq .download_url)" -o /tmp/bootstrap-vps.sh
bash /tmp/bootstrap-vps.sh --repo <owner>/<repo>
```

For a **public** repository, the plain raw URL works with nothing installed
first:

```bash
curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/main/apps/cli/bootstrap-vps.sh -o /tmp/bootstrap-vps.sh
bash /tmp/bootstrap-vps.sh --repo <owner>/<repo>
```

**Verify:** the script prints each of its six steps before running it and
checks the result after — `id -u`/`/etc/os-release`/`docker compose version`
preconditions, `gh` install + `gh auth login` + `gh auth setup-git`, Node.js
(installs Node 22 from NodeSource with a `[y/N]` prompt if missing or
older than 20; `--yes` answers for you), cloning this repository to
`/opt/infra/cli/<repo>` and building `kvox` onto `/usr/local/bin` (verified
with `kvox --version`), creating `/opt/infra/apps`, then a read-only
`kvox deploy doctor --skip-proxy` (its exit code is reported, not fatal) and
either the interactive menu or, with `--no-tui`, the exact next command to
run. It's idempotent — re-running it is a no-op except for `--update`, which
pulls and rebuilds the CLI checkout itself. The full flag table and the
script's own six-step breakdown are in
[the CLI README](../../apps/cli/README.md#fresh-server-in-three-commands);
this is the operator-facing shortcut, not a second copy of that reference.

Skipping the script means doing its steps 2–5 yourself: clone your repository,
`npm install --workspace=cli && npm run build --workspace=cli`, put
`apps/cli/dist/cli.js` somewhere runnable, `mkdir -p /opt/infra/apps`, then
continue at section 3 below.

## 3. Installing for the first time

`kvox deploy` has no SSH client and never dials out to a server on your
behalf — you're already on the VPS (via the bootstrap script or your own
SSH session), and everything below runs **on the VPS**.

1. **Run `doctor`** (section 1) and fix everything it reports before going
   further. A required failure here is cheaper to fix now than mid-install.

2. **Run `install`:**

   ```bash
   kvox deploy install --domain app.example.com
   ```

   This is interactive by default, in nine steps, in this order — each
   verified before the next opens, so a wrong answer is caught immediately
   instead of fifteen questions later:

   | Step | Asks for | Verified before moving on |
   |---|---|---|
   | Domain | The public hostname (`APP_URL` and the OAuth callback are derived from it) | `dns-resolves`, `dns-points-here` |
   | Database | `POSTGRES_HOST`/`PORT`/`USER`/`PASSWORD`/`DB`/`SSL` — nothing is pre-filled for the host | `database-reachable`, `database-credentials`, `database-exists` (offers to `CREATE DATABASE` if it's the one thing missing — section 3.2), `database-privileges`, `database-vector-extension` |
   | Secrets | `JWT_SECRET`, `COOKIE_SECRET`, `SECRETS_ENCRYPTION_KEY` — generated with a CSPRNG unless you paste your own | — |
   | Google OAuth | `GOOGLE_CLIENT_ID`/`SECRET`/`CALLBACK_URL` — the exact redirect URI is printed first | `google-oauth-credentials`: a client id missing `.apps.googleusercontent.` fails outright; one on a reserved TLD (a well-formed placeholder) warns and skips Google entirely; otherwise the pair is presented to Google's own token endpoint with a bogus authorization code — `invalid_client` fails (not a real pair), `invalid_grant` passes (it is). A pass proves the credentials are real, not that login will work: a secret can't be fully exercised without a browser round-trip, and redirect-URI registration isn't checkable from here. Google being unreachable warns rather than fails |
   | Administrator | `INITIAL_ADMIN_EMAIL` — also the certificate registration address unless `--email` overrides it | — |
   | Resources | The loopback port, job worker slots, and container memory limits — each **measured from this server and applied, not asked** (issue #257), shown with its reason here and in the Review step. Pass `--answer APP_BIND_PORT=3600` (or any of the four) to decide one yourself, or `--all` to be asked about every one; a value already in `.env` is never second-guessed. The port clears three sources: the other apps under `--apps-root`, every host port Docker has been told to publish (including **stopped** containers, which nothing else can see), and a live bind probe | — |
   | Everything else | Every remaining `.env.example` key not already asked, only with `--all` | — |
   | Review | The full set of answers, before anything is written | — |

   **Object storage is not asked.** The bucket, region, endpoint and keys are no longer `.env` variables (issue #469): after the install, sign in as the initial administrator and enter them at `/admin/settings/storage` (Test, then Save). Uploads answer 503 until you do. No storage value stays in `.env`: since #483 the Content Security Policy allows any `https:` origin in `connect-src` and `media-src`, so the bucket's origin is not written into nginx (a plain-http origin such as a local MinIO is added in `infra/nginx/app.d/csp/`, see ["The generated infrastructure files"](#the-generated-infrastructure-files-483)). See [`docs/runbooks/storage-configuration.md`](../runbooks/storage-configuration.md).

   The full pipeline, in order, is: preflight → the `devnet` network →
   `gh auth setup-git` → checkout → environment (the wizard above) →
   validate-environment (the database checks) → build → migrate → seed →
   start → wait for `/api/health/ready` → publish (prove the domain routes
   here, issue the certificate, write the vhost) → an external HTTPS
   verification, printing each step's result as it completes.

   Everything lands under `/opt/infra/apps/<name>/`, where `<name>` defaults
   to the repository's own name and doubles as the docker compose **project**
   name — this is what keeps a second app on the same box from replacing the
   first app's containers. Pass `--name <app>` to choose it explicitly, or
   `--root <dir>` to name the full path outright.

3. **If it fails partway through**, fix whatever it reported and run the
   *same command again* — `install` is idempotent, and each step is safe to
   re-run. Add `--resume` to skip straight to the step that failed rather
   than re-checking everything before it.

   You can run that from inside the deployment itself — `cd
   /opt/infra/apps/<name>` (or anywhere below it) and `kvox deploy install
   --resume`. The state file there names the deployment, so nothing else has
   to be re-supplied; this works even when `/opt/infra` is itself a git
   repository, which used to make the CLI refuse (issue #266). From the apps
   root itself, or from anywhere that names no deployment, pass `--name
   <app>` (or `--root <dir>`) as before.

4. **Once it succeeds**, do not treat a clean `install` as "the site is
   live and correct" until you've done section 4 — the seed does not create
   anyone who can log in.

For a scripted or first-time-nervous install, add `--staging` (section 8)
and/or `--non-interactive --answers-file <path>` (which fails, listing
what's unresolved, instead of prompting — the domain may be given in the
file as `APP_DOMAIN`).

Full flag reference and exit codes: [`apps/cli/README.md`, "Deploying to a
server"](../../apps/cli/README.md#deploying-to-a-server).

### 3.1 pgvector, before you install

Semantic search stores embeddings in a `vector` column, so the migration that
creates its tables runs `CREATE EXTENSION IF NOT EXISTS vector`. `vector` is
not a trusted extension in PostgreSQL 16: creating it needs a superuser (or a
role your provider has explicitly permitted). Doctor asks about it up front —
as `pgvector available` — so you find out now rather than mid-migration, with
the repository already cloned and `.env` already written.

What doctor reports, and what to do:

| Result | What it found | What to do |
|---|---|---|
| `pass` | The extension is already installed, or it is available and your role may install it | Nothing. |
| `warn` | It is available, but the connecting role is not a superuser | Probably fine — some providers permit it anyway. If the migration then fails, run the command below once. |
| `fail` | The server offers no `vector` extension at all | Install the package, then the extension, before you install the app. |

The remedy, in the order you have to do it in:

```bash
# 1. The server-side package, on the machine PostgreSQL runs on.
#    Debian/Ubuntu (match your server's major version):
apt install postgresql-16-pgvector
#    RDS, Cloud SQL and Azure Database for PostgreSQL ship it already —
#    there it only needs enabling, not installing.

# 2. The extension, in your application database, as a superuser:
psql -h <POSTGRES_HOST> -p <POSTGRES_PORT> -d <POSTGRES_DB> -c 'CREATE EXTENSION vector;'
```

This blocks semantic search only — nothing else in the application uses the
extension. `kvox deploy update` checks it too, not just `install`: an
already-running deployment is exactly the one that *receives* the migration. The migration is deliberately **not** softened to skip it when it
is missing: a per-deployment "some databases have these tables and some
don't" is not a state anyone can diagnose later, whereas this refusal is one
command to fix. See
[`docs/specs/vps-deploy.md` §9.1](../specs/vps-deploy.md#91-database-vector-extension-the-pgvector-preflight-issue-179-epic-165).

### 3.2 Creating the database, if it isn't there yet (issue #238)

The Database step above still expects the database itself to already exist —
the credentials, the server and the network path are always the operator's
to provide, and that hasn't changed. What's new is that when `database-exists`
fails because the database is genuinely absent (not a wrong host, not a
rejected password — those still fail exactly as before), the wizard offers a
shortcut instead of only printing a remedy to run by hand:

```
The database does not exist yet: appdb on db.example.com:5432 as appuser.
The credentials above already authenticated against this server.
Create the database appdb now? (Y/n)
```

Saying yes runs one statement, `CREATE DATABASE`, against the same server the
credentials just authenticated against, then re-runs the step's checks — so
`database-privileges` and `pgvector available`, both of which had nothing to
check a moment ago, answer for real. Saying no leaves things exactly as they
were: the step fails, the same `createdb -h ... -U ... <db>` remedy prints,
and you run it yourself in another terminal before re-entering the step.

This only works when the supplied role has `CREATEDB` (or is a superuser).
Most managed PostgreSQL offerings — RDS, Cloud SQL, Azure Database for
PostgreSQL — grant it to the role you create by default; a shared or
more tightly locked-down role may not have it, and that's an ordinary refusal,
not a bug: the wizard reports it and hands you the same `createdb` command,
or the one-line grant (`ALTER ROLE <user> CREATEDB;`) an administrator can run
instead.

Nothing here creates a role, an extension, or anything beyond that one empty
database — the pgvector step above still runs afterward, on its own, exactly
as it would have if the database had existed from the start. Under
`--non-interactive` there's nobody to ask, so nothing is created unless you
pass `--create-database`; with a terminal that same flag only changes the
default answer shown above, and you're still asked. Full design and the
rejected alternatives:
[`docs/specs/vps-deploy.md` §20](../specs/vps-deploy.md#20-creating-the-database-on-request-only-issue-238).

### 3.3 The database role, on a new install (#471)

The login you give the wizard (`POSTGRES_USER` and `POSTGRES_PASSWORD`) is the
role the API runs as, and it must be an ordinary role that owns the database:
as a superuser it would skip row-level security and the Doctor would report
`db.rls_role` as `fail`. The server, and the superuser who administers it, are
yours; create the role, the database and the extensions once, as that
superuser, before you install:

```bash
psql -h <POSTGRES_HOST> -p <POSTGRES_PORT> -U postgres -d postgres \
  -v ON_ERROR_STOP=1 -v app_user=kvox_app -v app_password='<password>' <<'SQL'
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE;
ALTER ROLE :"app_user" SET createrole_self_grant = 'inherit, set';
CREATE DATABASE appdb OWNER :"app_user";
SQL

# The extensions, in that database AND in template1, as the superuser
# (section 3.1), with their comments cleared so a restore under the ordinary
# role works:
for DB in appdb template1; do
psql -h <POSTGRES_HOST> -p <POSTGRES_PORT> -U postgres -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
COMMENT ON EXTENSION vector IS NULL;
COMMENT ON EXTENSION pg_trgm IS NULL;
COMMENT ON EXTENSION "uuid-ossp" IS NULL;
SQL
done
```

Then run the wizard with `kvox_app` and its password. `CREATEDB` is what restore
needs, `CREATEROLE` what the worker-node credential broker needs (without it
the broker answers `guided`, as on any managed PostgreSQL); the extensions stay
owned by the superuser. The role runbook,
[`docs/runbooks/application-role.md`](../runbooks/application-role.md), is the
same procedure for a database that already has data. On RDS, Cloud SQL and Azure
Database for PostgreSQL, run the same statements as the provider's administrative
role (`rds_superuser` and equivalents): that role may be unable to grant
`CREATEROLE` (the broker then answers `guided`), and it creates the extensions
in both the application database and `template1`.

## 4. After install: the first login (do this before anything else)

**A successful `install` does not create an admin user, or any user at
all.** The seed (`apps/api/prisma/seed.ts`) writes an **allowlist row** for
`INITIAL_ADMIN_EMAIL` — the same mechanism the "Email Allowlist" section of [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) (§7.5) describes for local development —
and nothing more. Nobody is an admin, and nobody has an account, until that
exact email address completes Google OAuth login at `https://<domain>`.

1. Open `https://<domain>` in a browser.
2. Log in with Google, using the exact address configured as
   `INITIAL_ADMIN_EMAIL` during the environment wizard.
3. This creates the account and grants it the **admin** role, the same
   first-login bootstrap local development relies on.
4. From there, use the admin panel (`/admin/settings/users`, Allowlist tab)
   to add every other address that should be able to log in — the allowlist
   restricts access to pre-authorized emails only, and `INITIAL_ADMIN_EMAIL`
   is the only address the seed adds automatically.

**Verify:** `https://<domain>` loads over a trusted certificate (not the
`--staging` one, if you used it) and the admin panel shows the account you
just created.

## 5. Status and about

Two different questions, two different commands.

```bash
kvox deploy status
```

**Is it up, and is it current?** Container state, an immediate
`/api/health/ready` poll, a fetch-and-compare against the remote (bounded to
ten seconds, never cloning — rendered as an `Update: N commits behind` line),
and migration state reported **as its own fact**, never inferred from the
health probe.

**`/api/health/ready` returning 200 only proves the app can run `SELECT 1`
against the configured database.** It passes against a completely empty,
unmigrated database exactly as readily as a fully migrated one, because
that's all the underlying check does. This is why `status` reports
"Migrations: up to date" as its own line, and why the install/update
pipelines treat their own migrate step's exit code — not the later health
wait — as the only real evidence a migration ran.

```bash
kvox deploy status --domain app.example.com   # also checks external HTTPS
kvox deploy status --json || alert 'deployment unhealthy'
```

Exit codes: `0` serving and current, `1` installed but unhealthy, `2`
nothing installed under `--apps-root` (or at `--root`) — the distinct exit
matters for monitoring, since "nothing is installed here" and "something is
installed and broken" need different alerts.

```bash
kvox deploy about
```

**What is deployed, when, by whom, and on what.** Three blocks — Application
(the running process's own version, Node, uptime, PostgreSQL version and
applied migration count, read live from `GET /api/admin/about`), Deployment
(revision, ref, repository, domain, when installed/last updated, by which
command, the previous revision, and the same `Update: N commits behind`
line), and Server (hostname, OS, kernel, CPU, memory, disk, Docker/Compose/
Node **as recorded at deploy time**, with any live value that has changed
since shown beside it, e.g. `3.8 GiB (now 7.6 GiB)`). `--check` fetches the
remote first so the Update line is current; without it, it reports what was
last recorded. It is **informational, never a health verdict** — a stopped
API or an unreachable remote is reported inline and still exits `0`; use
`status` for the check a monitor should act on.

**Verify:** `kvox deploy about --json | jq .deployment.commitSha` matches
`git -C /opt/infra/apps/<name>/repo rev-parse HEAD` on the server.

## 6. Updating

```bash
kvox deploy update --check
```

**Always run `--check` first.** It fetches and prints `current <sha> ->
latest <sha>, N commits behind` with the commit subjects — or `already up to
date` — records the result in `deploy-info/info.json` (what `about` and the
web Console's About page both read), and exits `0` either way, **with
nothing checked out, built, or written to the state file.** Read what it
would apply before you apply it.

```bash
kvox deploy update
```

Fetches, and if the resolved ref's commit has moved, prints the same block
`--check` would, then rebuilds, migrates, re-seeds, restarts, and
re-verifies. Its preflight checks the database first — reachable,
credentials, the database exists, and `pgvector` (section 3.1) — because the
pipeline migrates a few steps later; an update that can't use the database
now stops before it stops the API container, not inside `migrate`. It refuses outright if nothing is installed at `--apps-root`/
`--root` — run `install` first. **If the revision hasn't moved, `update`
exits `0` and does nothing else** — no rebuild, no restart, no seed — which
is what makes it safe to run unattended:

```cron
# Check nightly at 03:00; does nothing if there's no new revision
0 3 * * * cd /opt/infra/apps/<name> && kvox deploy update --non-interactive >> /var/log/kvox-update.log 2>&1
```

Three behaviors surprise people who've operated the shell-script deployments
this replaces, and all three are deliberate:

**It asks for an application version, and pushes it back to your
repository.** Every deploy that actually deploys something picks a version —
suggesting a patch bump you can override — writes it into `apps/api` and
`apps/web`, sets `APP_VERSION` in the deployment's `.env`, and, *once the
deployment is healthy*, commits and pushes those files to the branch you
deployed. That is what makes the **Version** on the About page, and the line at
the foot of **Settings**, mean something. Unattended runs take the suggestion;
`--app-version <semver>` chooses one outright and `--no-version-bump` skips it
entirely. A push that can't happen — a tag deploy, a fork you can't push to,
another server that pushed first — is a **warning, never a failed deploy**: the
server is running the new version either way. An update with nothing to apply
versions nothing, which is what keeps the cron above harmless. Full detail:
[`apps/cli/README.md`, "The application
version"](../../apps/cli/README.md#the-application-version).

**The seed re-runs by default, on every update.** `apps/api/prisma/seed.ts`
is entirely upserts, and re-running it is the *only* way a permission or role
row a newer release adds actually reaches a server that was installed
earlier. Skip it only if you've hand-edited seeded rows and don't want them
upserted back — `--skip-seed`.

**There is no automatic rollback.** A partly-applied database migration
can't be safely undone by checking out the old application code — that's a
decision that needs a human, not a heuristic. On failure, `update` prints the
previous revision and the exact command to redeploy it:

```bash
kvox deploy update --ref <previous-sha> --force
```

**Verify:** `kvox deploy status` reports healthy and current, and
`kvox deploy about --json | jq .deployment.commitSha` matches the new `HEAD`.

Full flag reference: [`apps/cli/README.md`, "Deploying to a
server"](../../apps/cli/README.md#deploying-to-a-server).

### Updating a server: CLI first, then the app

Two things are installed on a server, and each has its own update command.

| What | Where | Updated by |
|---|---|---|
| The CLI (`kvox`) | `/opt/infra/cli/<repo>`, built once by `bootstrap-vps.sh` | `bash apps/cli/bootstrap-vps.sh --repo <owner>/<repo> --update` |
| The application | `<deployRoot>/repo` (default `/opt/infra/apps/<name>/repo`) | `kvox deploy update` |

`kvox deploy update` never touches the CLI. A new revision can need a newer CLI
(a value its compose files require, a step it runs), and an older CLI cannot supply
what it has never heard of. So, as root:

```bash
kvox --version                                   # compare with apps/cli/package.json on the branch you deploy
git -C /opt/infra/cli/<repo> pull --ff-only      # first, so the script you run below is the new one
bash /opt/infra/cli/<repo>/apps/cli/bootstrap-vps.sh --repo <owner>/<repo> --update
kvox deploy update --check                       # then the app, as in this section
kvox deploy update
```

`--update` fetches and pulls the CLI checkout again and rebuilds `kvox`; the explicit
`git pull` first keeps the shell from running a script that changes under it. Update
the CLI first whenever `kvox --version` is older than the `apps/cli/package.json` of
the revision you are about to deploy. If an update already failed at **Build images**
for this reason, see [Troubleshooting](#13-troubleshooting).

**Retrying a failed update.** `fetch` moves `<deployRoot>/repo` to the new revision
before anything is built. A CLI built from this release (`apps/cli` 1.10.2 or newer)
records the revision of the last update that *succeeded* (`deployedHead` in the state
file), so after a failure a plain `kvox deploy update` runs every step again: no
`--force`. The rollback hint it prints names that last good revision, not the broken
one. An older CLI treats the already-moved checkout as `Already at <sha>; nothing to do`
and needs `--force`; so does the first retry after you update the CLI over an update
that failed under the older one, because that state file has no `deployedHead` yet.

### After the notifications and email slice (#470)

The update that adopts the platform's email and notifications slices changes no
table and rewrites no row: the stored email settings, the SMTP and SES
credentials, the VAPID key pair (the `webPush` row and the `push_vapid`
credential), every browser push subscription, each user's notification
preferences and the broadcast history are reused as they are. Rollback is
reverting the release; no data moves in either direction. Do three checks once
the update is healthy, signed in as an administrator:

1. **`/admin/settings/push`.** It should show the key pair configured and
   enabled. Press **Test & diagnostics** and confirm a test push reaches your
   device. If it shows **not configured** on a server where push worked before,
   the server was running on the `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and
   `VAPID_SUBJECT` variables, which are no longer read: press **Generate & enable**
   (browsers re-subscribe the next time they open the app). See
   [`docs/runbooks/vapid-keys.md`](../runbooks/vapid-keys.md#12-after-the-470-deploy).
2. **`/admin/settings/email`.** Check the provider, sender and the masked
   password status, then **Send test email**. **Amazon SES: re-enter the
   access key ID and the secret access key on this page after the deploy.** The
   key ID is now stored in the email settings row and the secret in the
   encrypted credential store (`email_ses`); `AWS_ACCESS_KEY_ID` and
   `AWS_SECRET_ACCESS_KEY` are no longer read. Until you do, SES sends fail and
   show up as failed deliveries. `S3_REGION` is kept only as the default SES
   region when none is saved. SMTP is unaffected: its stored settings and
   password are reused. Every email now carries the brand mark, and the brand
   colour follows the theme colour in `packages/shared/identity.json`.
3. **Broadcasts.** `/admin/settings/broadcasts` is the packaged page; nothing to
   do, but organization administrators can now reach it (see
   [`docs/specs/notification-broadcasts.md`](../specs/notification-broadcasts.md#packaged-implementation-470)).

### After the backup, telemetry and database-role slice (#471)

This update replaces three things at once, and the order matters. It changes no
table and rewrites no row; rollback is reverting the release, plus section 7 of
the application-role runbook if you had already switched the login.

**1. The database role (do this first, before you deploy the release).** The
API must stop connecting to PostgreSQL as `postgres`. A superuser skips
row-level security, so tenant isolation is inert and the Doctor check
`db.rls_role` fails. Follow
[`docs/runbooks/application-role.md`](../runbooks/application-role.md): take a
verified backup, rehearse on a restored copy, create the role, transfer ownership
with `apps/api/scripts/transfer-ownership.sql` in a short window, then set
`POSTGRES_USER` and `POSTGRES_PASSWORD` in `.env` to the role and restart.
Your `.env` keeps the login it already names, so deploying the release alone
changes nothing; but if it defines no `POSTGRES_USER`, the compose default is now
`kvox_app`, which must exist first. `APP_DB_USER` and `APP_DB_PASSWORD` are for
development and test volumes only; the deploy wizard never writes them.

**2. Backups.** Database backup and restore are now the platform's. The stored
`databaseBackup` policy, the schedule, the archives under `database-backups/`
and the four job types are unchanged, and so are the `nodes.jobSecretBrokerEnabled`
and `databaseBackup.nodeOffloadEnabled` values. Every dump and restore now
carries the row-level-security flag **and** option pair, so a backup from the
application role contains every organization's rows. After the switch, take one
backup from `/admin/settings/db-backup`, check it completes and verifies, and
confirm the Doctor's `backup.rls-bypass` check passes. A restore now also checks
that the target cluster offers `vector` and `pg_trgm` (the `kvox-extensions`
gate). A worker node running backups already carries the same pair in its own
`pg_dump` wrapper (since #463), so no node change is needed
(`docs/deployment/worker-nodes.md`).

**3. Telemetry (optional).** The previous observability overlay is gone. The new
one is the platform's collector plus GreptimeDB, read back by the in-app
explorer and dashboard (`/admin/settings/telemetry` and the pages beside it). A
deployment has it **when its `.env` carries the three GreptimeDB passwords**;
`update` enables no group, so to turn it on edit `.env`:

```bash
# in /opt/infra/apps/<name>/.env (strong values; the template's change-me-* are refused)
GREPTIME_WRITER_PASSWORD=...
GREPTIME_READER_PASSWORD=...
GREPTIME_ADMIN_PASSWORD=...
OTEL_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
```

then `kvox deploy update` (or `kvox deploy install` for a new box). Unattended installs that use the overlay fail until the three passwords (and any `POSTGRES_MONITOR_*`) are supplied. The
CLI then brings the stack up with `base`, `prod`, `telemetry`, `vps`,
`vps.telemetry` in that order (`docs/specs/vps-deploy.md` section 15.1). Nothing is
published on a public interface: the collector publishes no port, and GreptimeDB's
PostgreSQL wire port is bound to `127.0.0.1:14003` (`GREPTIME_BIND_PG_PORT`, give
each deployment on a shared host its own); reach it with
`ssh -L 14003:127.0.0.1:14003 <host>` and log in as `GREPTIME_READER_USER`. The
SQL dashboard on 4000 is not published at all.

**Memory.** GreptimeDB is capped at 1 GB and the collector at 256 MB, against
512 MB for the API and 128 MB for the web container. An observability VPS needs
about 2 GB of extra headroom, and the wizard's `API_MEM_LIMIT` suggestion does not
account for it. Check that the host has that room beyond the API, web, Nginx and
(if local) PostgreSQL limits before you enable it; on a small VPS leave telemetry off and keep
`OTEL_ENABLED=false`. Remove the old observability lines from `.env` (the six
variables of the previous trace UI); they are no longer read.

Three checks once the update is healthy, signed in as an administrator:

1. **`/admin/settings/doctor`.** `db.rls_role` and `backup.rls-bypass` pass.
2. **`/admin/settings/db-backup`.** Run a backup and confirm it completes.
3. **With telemetry on:** make a request, then find its trace in the explorer
   and confirm the dashboard renders. If GreptimeDB is unreachable the API
   reports telemetry as unavailable; it does not fail.

### After the speaker voiceprints slice (epic #821)

Voice-based speaker suggestions ([ontology §8.1](../specs/ontology.md#81-voiceprint-suggestions-epic-821-calibration-822)) are off until a user opts in, and need no environment variable and no migration step beyond the usual `prisma:migrate` (`add_kg_voiceprints`). What the operator needs to know:

- **Egress for the model.** The model (about 30 MB, from a pinned GitHub release asset) is downloaded by the deploy step `voice-model`, right after the health check of `deploy install` and `deploy update`, and otherwise by the first job that needs it (`kg.voiceprint_enroll`, `kg.voice_match`). The API container must reach `github.com` and `release-assets.githubusercontent.com` (the download is refused if a redirect leaves the allowed hosts, and refused if the SHA-256 does not match). The step never fails a deploy: with no egress it logs a warning and the jobs fail and retry; nothing else is affected.
- **The model is persistent.** `infra/compose/app.prod.voiceprint-models.compose.yml` (app-owned, applies to `prod` and `vps`) mounts the named volume `voiceprint-models` at `/var/lib/voiceprint-models`, the directory the API uses when it exists and is writable; without it (development) the model sits under `<os tmpdir>/<app slug>-models` and is lost with the container. `deploy uninstall` runs `docker compose down -v` and removes the volume with the rest; a later install downloads the model again. To install or inspect it by hand: `docker compose exec api npm run voiceprints:model -- status` (or `ensure`).
- **Memory: the API default is now 1G.** The embedder runs in a worker thread and adds about 300 MB resident to the API's own, so `API_MEM_LIMIT` defaults to `1G` (it was `512M`). An existing deployment keeps the value in its `.env` (the environment drift step only adds missing keys), so raise it yourself where it is below `1G`: set `API_MEM_LIMIT=1G` in `<deploy root>/repo/infra/compose/.env` and run `deploy update --force`.
- **ffmpeg** is required to decode the audio and is already in the API image. Resource cost while matching: about 4 s of CPU per minute of audio and about 330 MB of resident memory with the model loaded, in a worker thread.
- **Verify** with `deploy doctor`: `voiceprint-model-egress`, `api-memory-limit`, `pgvector-extension` (required), `api-ffmpeg` and `voiceprint-model-cache`; ids, conditions and remedies are in the [CLI README](../../apps/cli/README.md#kvox-deploy-doctor).

### Updating from the admin UI (#840)

Since platform `0.1.0-next.47` an administrator can update the deployment from **Administration → Operations → Software update** (`/admin/settings/software-update`) instead of a shell. The page needs `software_update:read`; checking, starting and cancelling an update need `software_update:write` (both Admin only). The API never runs the update itself: it writes a signed request into `<deploy root>/update-spool`, and a host runner (a systemd `.path`/`.service` pair) runs `kvox deploy update` for it, writing progress the page follows across the API restart. Spec: the platform's `docs/specs/software-update.md`.

1. **Install the runner.** `kvox deploy install` and `kvox deploy update` install or refresh it (the `update-runner` step, which also provisions `UPDATE_RUNNER_SECRET` and the `update-spool` mount). Without passwordless sudo the step ends skipped and prints the command to run once, from the deployment folder, as the user who deploys: `sudo env "PATH=$PATH" kvox deploy runner install`.
2. **Check it.** `kvox deploy runner status` shows whether the units are installed and active, and the user the runner runs as. The page shows the same as a chip; with no runner it offers the install command instead of the Update button.
3. **Back up first.** The wizard's "Back up first" option takes a database backup through the db-backup slice (the same runner as `/admin/settings/db-backup`) before the update starts; the page says why when it is unavailable (the backup storage provider is not configured or not the active one).
4. **Remove it.** `kvox deploy runner uninstall`, or `kvox deploy uninstall`, which removes the units with the rest.

### The generated infrastructure files (#483)

`infra/` is no longer maintained by hand. `npm run platform:infra:sync` renders it
from `@marinoscar/platform-infra` (pinned in the root `package.json`) with the
identity in `packages/shared/identity.json`, writes `infra/platform-infra.lock.json`,
and CI fails on drift with `npm run platform:infra:sync -- --check`. The files are
committed, because a VPS deploy runs Compose in a git checkout with no `node_modules`.

| Generated (header `GENERATED from @marinoscar/platform-infra`; never edit) | App-owned (created once, edit freely) |
|---|---|
| `infra/compose/{base,dev,devdb,prod,vps,worker,worker.build,test}.compose.yml`, `telemetry.compose.yml`, `vps.telemetry.compose.yml`, `postgres-init/10-application-role.sh` | `infra/compose/app.*.compose.yml` overlays, applied after every platform file |
| `infra/compose/.env.example`, `.env.worker.example` | `infra/compose/app.env.example`, appended to `.env.example` |
| `infra/nginx/{nginx.conf,csp.conf,csp.dev.conf}`, `infra/nginx/platform/*` | `infra/nginx/app.d/` (`locations/`, `csp/`, `http/`, `server/`, `permissions-policy.conf`) |
| `infra/otel/otel-collector-config.yaml` | `infra/otel/app-collector.yaml`, `postgres-init/20-*.sh` |

What this app adds, and why each one is an overlay and not an edit:

| File | Scope | What it does |
|---|---|---|
| `app.prod.memory-limits.compose.yml` | prod, vps | The API and web memory limits read `API_MEM_LIMIT` and `WEB_MEM_LIMIT` (defaults 512M and 128M, equal to `prod.compose.yml`). |
| `app.vps.no-stack-agent.compose.yml` | vps | Puts `stack-agent` (the one container that holds the Docker socket) in the `disabled` profile. |
| `app.devdb.pgvector.compose.yml`, `app.test.pgvector.compose.yml` | devdb, test | `pgvector/pgvector:pg16` for the development and test databases; the migrations create `vector`, which the platform's `postgres:16-alpine` does not ship. |
| `app.env.example` | `.env.example` | `API_MEM_LIMIT`, `WEB_MEM_LIMIT`, `KG_MIGRATE_SCHEDULE_ENABLED`. |
| `app.d/locations/app-streams.conf` | nginx | The three SSE routes (`/api/notes/:id/stream`, `/api/note-generations/:id/stream`, `/api/ask/messages/:id/stream`) through the platform's unbuffered, 600 s `sse-proxy.conf`. The edge proxy has the same three through the CLI's `proxy.streamPaths`. |
| `app.d/locations/app-uploads.conf` | nginx | `client_max_body_size` for the two multipart routes (`POST /api/graph/imports`, 21m; `POST /api/notes/sources/documents`, 257m, the API enforces `ai.maxDocumentBytes`). The generated `/api` location sets none, so nginx's 1 MiB default applied to them before. |
| `app.d/permissions-policy.conf` | nginx | `microphone=()`, as this app has always sent it (the platform default is `microphone=(self)`). |

**What changed for an operator**

- **Content Security Policy is wider.** The old policy named one storage origin in
  `connect-src` and `media-src`; the platform's allows `https:` in both, which
  covers presigned upload and playback URLs wherever the bucket lives. `script-src`,
  `default-src`, `object-src` and `frame-ancestors` are unchanged. `STORAGE_CSP_ORIGIN`
  is gone from `.env.example` and is ignored if left in `.env`. A **plain-http**
  origin (a local MinIO at `http://localhost:9000`) is no longer allowed: add
  `infra/nginx/app.d/csp/connect-src.conf` and `media-src.conf` containing
  `default " http://localhost:9000";` (a leading space; see the platform's
  `connect-src.conf.example`) and recreate nginx. To keep the strict one-origin
  policy instead, mount your own `csp.conf` over `/etc/nginx/csp.conf` with an
  `app.*.compose.yml` overlay (the platform README's "The CSP override").
- **The development database role defaults to `app`**, not `kvox_app`: the
  generated `.env.example` carries `POSTGRES_USER=app` and `devdb`/`test` create that
  role. Deployments keep whatever their `.env` names; this is only the template default.
  `APP_DB_USER` and `APP_DB_PASSWORD` are gone from `.env.example` (`devdb` derives
  them from `POSTGRES_USER`/`POSTGRES_PASSWORD`).
- **Two values became required on the VPS stack.** The platform's `vps.compose.yml`
  refuses to render without `DEPLOY_ROOT` (it also defaults the deploy-info mount to
  `./.deploy`, where this app's file used `../../..`) and without `STACK_AGENT_TOKEN`,
  even though this app switches the stack agent off. A server deployed by CLI 1.8.0
  has neither guaranteed. A **current** CLI (1.10 or newer, which runs on the
  platform engine) records `DEPLOY_ROOT` from the deployment root and generates
  `STACK_AGENT_TOKEN` (hex, never asked) in its environment step, before it runs
  Compose. An **older** CLI does neither, and its `build` fails on the first update
  to this revision: the CLI on a server is updated separately from the app
  ([Updating a server: CLI first, then the app](#updating-a-server-cli-first-then-the-app)).
  Recovery: [Troubleshooting](#13-troubleshooting), "`required variable
  STACK_AGENT_TOKEN is missing a value`". If you run `docker compose` by hand against
  an un-updated `.env`, add both: the error names the variable; `openssl rand -hex 32`
  makes a token.
- **Ports and limits are unchanged**: nginx still binds `${NGINX_PORT:-3535}` in dev
  and `127.0.0.1:${APP_BIND_PORT}` on a VPS; nginx and the API now raise their
  open-file limit (65536) and nginx its worker connections for long-lived SSE.
- **The old trace UI stack is gone** (`otel.compose.yml`, Uptrace, #471); telemetry is
  the platform's `telemetry.compose.yml` (GreptimeDB and the collector).

**Changing it.** A change to a generated file goes into the platform package (a new
release, then `npm run platform:infra:sync`); a change for this app goes into an
app-owned file above. Never edit a generated file: `--check` fails the build and the
next sync overwrites it. After a rename (`scripts/rename.mjs`), run the sync again so
the identity and the lock follow. CI's `Build & Test` job runs `sync --check` and the
infra conformance suite (`apps/cli/src/infra-conformance.test.ts`): `docker compose config`
for every mode with the overlays, and `nginx -t` over `app.d/` with both CSP files.

## 7. Certificates and the renewal cron

Certificates live behind the shared proxy **container**, never on the host.
Issuance during `install` runs `docker run --rm certbot/certbot certonly
--webroot`, validated and reloaded with `docker exec <proxy-container> nginx
-t` / `nginx -s reload` — there is no host `certbot` and no host `nginx`
anywhere in this pipeline.

```bash
kvox deploy certs status
```

Lists every certificate behind the proxy with its expiry. Exits `0` while
all are valid, `1` when one has expired, `2` when there are none.

```bash
kvox deploy certs renew
kvox deploy certs renew --dry-run   # rehearse only; nothing written or reloaded
```

Runs `docker run --rm certbot/certbot renew` against the proxy's own
`letsencrypt/`/`webroot/` mounts; certbot itself decides what's due (within
30 days of expiry), and the proxy is `docker exec`-reloaded **only** when
something was actually renewed — a scheduled run on a quiet day touches
nothing.

```bash
kvox deploy certs --renew
```

Since 1.10 `certs renew` is `certs --renew` (this deployment's certificate, only
inside the renewal window; `--force` overrides), `certs renew --dry-run` is
plain `certs`, and `certs renew --install-cron` no longer exists. The old
spellings still work: `certs renew [--all] ...` and `certs status` are rewritten
to the new ones, because cron files written by earlier versions call them.

Renewal is scheduled by `install` and `update` themselves (their `renewal`
step), into `/etc/cron.d/kvox-certbot-renew`: `root`, twice a day, running
`certbot renew` then validating and reloading the proxy, unless something
else (a central script, `certbot.timer`, another cron line) already renews the
certificates, in which case it does nothing and says so. The files earlier
versions wrote, `/etc/cron.d/kvox-certs-<name>`, keep working through the
rewrite above until you remove them.
`doctor`'s `certificate-renewal` check recognizes it (or `certbot.timer`, or
any cron line mentioning `certbot`/`renew`) as evidence something is renewing
certificates on this box.

### This is the one step that may need your `sudo`

`/etc/cron.d` is `root:root`, and the CLI runs as an ordinary user on purpose
— `sudo kvox` resets `HOME` and logs `gh` out, which is why section 2 has you
create the deploy root with `sudo install -d -o $USER` rather than run the
tool as root. So on a standard server this one write fails, and it is
deliberately **not** fatal: the certificate has been issued, the vhost is
live, the site is serving HTTPS, and only the *future* renewal is unscheduled.

The install finishes and ends with an `Action required:` block naming the
error and the one line that completes it:

```bash
sudo install -m 644 /opt/infra/apps/<name>/kvox-certs-<name> /etc/cron.d/kvox-certs-<name>
```

The staged file is the exact one the CLI would have written — `cat` it first
if you like. Do **not** re-run the install under `sudo` to avoid this; that
trades one manual step for a logged-out `gh` much earlier in the run.

**Verify:**

```bash
ls /etc/cron.d/kvox-certs-*          # this app's entry should be listed
cat /etc/cron.d/kvox-certs-<name>    # root, 0644, `certs renew --all`
```

and `kvox deploy doctor --domain <domain>`'s `certificate-renewal` check
passes. `doctor`'s `cron-dir-writable` check tells you *before* installing
whether this step will be needed; it is `recommended`, never `required`,
because a root-owned `/etc/cron.d` is the ordinary case rather than a broken
server.

## 8. Using Let's Encrypt staging while you work out the setup

```bash
kvox deploy install --domain app.example.com --staging
```

`--staging` requests a certificate from Let's Encrypt's **staging**
environment instead of production. The certificate it issues won't be
trusted by a real browser, but the whole rest of the pipeline — the ACME
self-probe, webroot, vhost rendering, `nginx -t` validation, reload — runs
identically, so it's the right way to work out a first install's kinks.
Before spending any rate-limit budget at all, `install` writes a nonce under
the proxy's webroot and fetches it over
`http://<domain>/.well-known/acme-challenge/…` — the exact path the real
HTTP-01 challenge takes — and fails, naming the domain and what answered
instead, if the DNS record is wrong or the proxy isn't routing (see the
troubleshooting table).

A **failed** production issuance spends real, shared rate-limit budget: five
failures per hostname per hour, and 50 certificates per registered domain
per week, shared with *every* subdomain on that server, not just this app.
Use `--staging` until `doctor --domain <yours>` and a full `install
--staging` both come back clean, then run `install` again without the flag —
`install` skips issuance entirely when a usable certificate already exists,
so re-running costs nothing once staging already worked.

## 9. The layout on disk, and what's secret

```
/opt/infra/apps/<name>/
  repo/                       the CLI's own clone
  logs/                       the run journal (human .log + machine .jsonl)
  data/                       bind-mounted persistent data
  deploy-info/info.json       what the running application reads about itself
  .env                        the real environment file, 0600
  .appctl-deploy.json         the CLI's own state file, 0600
```

- **`.env`** (0600) is the canonical environment file. `repo/infra/compose/.env`
  is a *relative* symlink to it (`../../../.env`), so `rm -rf repo` on a
  reinstall never takes your secrets with it, and the link keeps working
  wherever the app folder ends up moved or bind-mounted. **Secret.**
- **`.appctl-deploy.json`** (0600) is the CLI's own deployment record — never
  mounted anywhere, refused outright if a newer CLI wrote it and this one
  doesn't understand the version. The filename keeps the pre-rename `appctl`
  spelling on purpose: it's read back off live servers, and renaming it would
  make every existing deployment invisible to `status`/`update`. **Secret**
  by construction, though it holds no credentials itself — treat it as you
  would any file that proves what's installed where.
- **`deploy-info/info.json`** (0644) is a **second, non-secret** file the CLI
  writes on every `install`/`update` (and refreshes `remote` on `update
  --check`/`status`) specifically so the running API can answer `GET
  /api/admin/about` with no database write and no restart — bind-mounted
  **read-only** into the `api` container at `/app/deploy-info`. **Not
  secret** — full schema:
  [`docs/specs/vps-deploy.md` §19](../specs/vps-deploy.md#19-the-deploy-infoinfojson-schema).
- **`repo/`** and **`data/`** hold no secrets of their own; `repo/` is an
  ordinary git checkout of the application, and its own `.env` is the symlink
  above.
- **`logs/`** (0600, both files) holds the run journal. Every value the CLI
  knows to be a secret is **redacted** from it before a single byte reaches
  disk — see section 10.

**Verify:** `stat -c '%a %n' /opt/infra/apps/<name>/.env
/opt/infra/apps/<name>/.appctl-deploy.json` both read `600`; `stat -c '%a %n'
/opt/infra/apps/<name>/deploy-info/info.json` reads `644`.

## 10. Logs

Every `doctor`, `install`, `update`, `uninstall` and `certs renew` run writes
two files under `<deployRoot>/logs/`: a timestamped human-readable `.log` and a
matching machine-readable `.jsonl` (one JSON object per executed subprocess:
`argv`, `cwd`, `exitCode`, `durationMs`, captured `stdout`/`stderr`,
`startedAt`). Both are written mode `0600`, and only the newest ten runs are
kept — older ones are pruned at the start of each new run.

**Every value the CLI knows to be a secret is redacted from both files
before a single byte reaches disk** — whether you typed it during the wizard
or the wizard generated it. This is what makes it safe to attach a `.log` to
a support request or a GitHub issue without a second pass to scrub it by
hand. The honest boundary: redaction is a substring match against *known*
secret values (the ones `env-metadata.ts` marks `secret: true`), not a
pattern-based scan of the output — a value your fork's own `.env.example`
introduces with no corresponding metadata entry won't be recognized as a
secret and won't be redacted. If you add a new secret-shaped variable to a
fork, add a `secret: true` entry for it in `env-metadata.ts` so both masking
and log redaction pick it up.

## 11. Starting over, and removing a deployment

There are two commands here and they are **not** the same size. Pick the
smaller one unless you really mean the larger.

### 11.1 "The install went wrong, let me start clean" — `uninstall`, then `install`

`install --fresh` (discard this app's local state only) no longer exists; the
command refuses with the recipe below. To start over:

```bash
kvox deploy uninstall --confirm <name>
kvox deploy install --domain app.example.com
```

`uninstall` keeps the proxy, the `devnet` network, the TLS certificate and the
database, so it is safe to reach for while iterating, and it copies the old
`.env` to `/opt/infra/apps/<name>.env.<timestamp>.bak` (mode `0600`) first.
To install over an existing deployment as it is (same `.env`, same record), use
`kvox deploy install --reinstall`.

**Why a start-over has to be explicit**: `.env` deliberately lives at
`<deployRoot>/.env`, *outside* `repo/` (section 9), so that a re-clone can't
take your secrets with it. That's right for a re-clone and wrong for a
start-over, and it is how a corrupt `.env` once survived three consecutive
install attempts and produced a failure at "Wait for health" on a deployment
that was, in fact, serving correctly (issue #259). If an install is behaving as
though it's reading something you thought you'd replaced, remove the deployment
with `uninstall` first.

### 11.2 "Remove this deployment from this server" — `uninstall`

This is also the `Uninstall` destination in `kvox tui` → Deploy, which runs
this exact command and asks for the same typed names.

**Look first. It costs nothing:**

```bash
kvox deploy uninstall --dry-run
```

`--dry-run` lists every path and container it would remove, needs no
confirmation, starts no subprocess, and writes nothing at all — not even a run
log. Read the list, then:

```bash
kvox deploy uninstall --confirm <name>
```

The confirmation is **the app's own name, typed** — not a `y/N`. That's the
same convention this application's own destructive API actions use
(`confirmation: "RESTORE"`, `"ROLLBACK"`, `"REMOVE"`), and typing the name
proves you're removing the deployment you think you are, not a neighbour on the
same box. Unattended, it must be given as `--confirm <name>`; there is no way
to reach the destructive path by leaving a flag off.

**What it removes:**

| | |
|---|---|
| The compose project | Containers, project networks and **named volumes** (`down -v --remove-orphans`) |
| The deploy root | `repo/`, `.env`, `logs/`, `data/`, `deploy-info/`, `.appctl-deploy.json` |
| The vhost | `<proxyRoot>/nginx/conf.d/<domain>.conf`, then the proxy is **reloaded** |
| The renewal cron | `/etc/cron.d/kvox-certs-<name>` — see the warning below |

**What it never removes, and why:**

| | |
|---|---|
| **Your database** | Not unless you pass `--drop-database` (section 11.2.1). Without it, `deploy` validates the database and never manages it; it holds your data and usually lives on another host, and the `dropdb` command is **printed** for you instead. |
| **Your object storage** | Not unless you pass `--purge-storage` (section 11.2.1). Without it, every upload, transcript, note and database backup stays in the bucket. |
| **The bucket itself** | **Ever.** Even with `--purge-storage`. You created it, it probably has a lifecycle policy and a CORS rule, and its name can't be reclaimed for hours. |
| **The `devnet` network** | Shared with every other app on this server. |
| **The shared proxy container** | Likewise. Its vhost for *this* app is removed and the proxy reloaded; the container is never stopped, restarted or removed, because that takes every other site on the box down with it. |
| **TLS certificates** | Always kept. Let's Encrypt allows only **5 duplicate certificates per week** for the same hostname set, and a reinstall re-requests one — so destroying and re-requesting on each attempt at a broken install locks you out of issuing for **your own domain** for a week. (`--certs` no longer exists; delete one by hand with certbot if you really mean it.) |

**The renewal cron entry is never removed.** The platform's `uninstall` keeps
it, because it is per host and renews every application's certificates, so
removing a deployment can no longer switch off renewal for its neighbours. An
entry that earlier versions wrote for this app (`/etc/cron.d/kvox-certs-<name>`)
is also left; delete it by hand if you want it gone.

**Your `.env` is backed up before it is deleted**, to
`/opt/infra/apps/<name>.env.<timestamp>.bak`, mode `0600` — outside the
directory being removed, or it wouldn't be a backup. It holds secrets the
wizard generated that exist nowhere else. (`--keep-env` no longer exists: the
copy is the recovery path.)

**Verify:**

```bash
ls -la /opt/infra/apps/                     # the app folder gone, the .bak there
docker ps -a --filter label=com.docker.compose.project=<name>   # empty
ls /opt/infra/proxy/nginx/conf.d/           # this app's .conf gone, others intact
docker exec <proxy-container> nginx -t      # still valid for every other site
ls /etc/cron.d/kvox-certs-*                 # at least one entry should remain
```

### 11.2.1 "…and the data too" — `--drop-database` and `--purge-storage`

`uninstall` on its own removes the **deployment**. Your database and your
bucket survive it. If you want them gone as well, ask for each by name.

**Look first — this costs nothing and destroys nothing:**

```bash
kvox deploy uninstall --dry-run --drop-database --purge-storage
```

That prints a full inventory *before* anything is confirmed: how many objects
and how many bytes sit under each of this application's prefixes, **anything
else in the bucket that isn't ours**, and the database's name, host, size and
how many sessions are open on it right now. Read the numbers. Then:

```bash
kvox deploy uninstall --confirm <name> \
    --purge-storage --confirm-bucket <bucket> \
    --drop-database --confirm-database <database>
```

**Three separate typed names, and that is the point.** The app's name
authorises removing the deployment; the bucket's name authorises emptying the
bucket; the database's name authorises dropping the database. A word typed for
one **cannot** authorise another — there is deliberately no single "yes, delete
the data too" flag, and there won't be one. Unattended, each must arrive as its
own `--confirm*` flag.

**What `--purge-storage` actually deletes.** There is no per-app folder in your
bucket: this application writes at bucket *root*, under the key prefixes it
registers (the platform's and this app's: avatars, database backups, node
outputs, notes, transcripts, uploads, and the platform's own). Since 1.10 the
purge runs **inside the api image** (`npm run storage:purge`, the platform's
`runStoragePurgeCli`), against the live storage configuration, and re-checks the
bucket name you typed against it there. Only registered prefixes are emptied,
never a listing of the whole bucket, so on a bucket you share with something
else the rest is left alone; a versioned bucket has its versions and delete
markers removed by id. The bucket itself is never deleted.

> The api image must provide the `storage:purge` script for this to work;
> without it `--purge-storage` stops before removing anything and says so.

> **If your bucket has versioning on**, deleting an object normally writes a
> *delete marker* and quietly keeps every byte — and the bill. This does not:
> it removes each version and delete marker **by id**, so the data really goes,
> and the output says which mode it used. If the credentials can't read the
> versioning setting, it assumes versioning is **on** and deletes by id anyway
> (harmless on an unversioned bucket).

**What `--drop-database` actually does.** One `DROP DATABASE "<name>"` against
the `postgres` maintenance database, using the `POSTGRES_*` credentials from
this deployment's own `.env`. It runs **after** the containers are stopped, so
usually nothing is connected and **no session anywhere is touched**.

If something *is* still connected — a `psql` you left open, a pooler, a second
copy of the app on another host — PostgreSQL refuses the drop. Rather than
leaving you with `ERROR: database is being accessed by other users`, the
command ends the sessions **on this one database only** and retries, then tells
you how many it ended. If it isn't allowed to end them, it prints the query
that names exactly what is holding the database open:

```bash
psql -h <host> -p <port> -U <user> -d postgres \
  -c "select pid, usename, application_name, client_addr from pg_stat_activity where datname = '<database>'"
```

**The order is fixed, and you cannot get a partial teardown by accident:**
containers stop → storage is purged → the database is dropped → the deployment
is removed. The deployment goes **last** because its `.env` is where the
credentials for the two steps before it live. If either extra fails, it is
reported under `Action required:` and the deployment is still removed — the
data being left behind is stated plainly rather than assumed.

If the bucket or the database can't be *read* at all (wrong key, no permission,
already gone), you are never asked to confirm it and it is never touched. The
run says why and removes the deployment anyway.

**Verify:**

```bash
aws s3 ls s3://<bucket>/                    # the six prefixes gone, anything else intact
psql -h <host> -U <user> -d postgres -c '\l' | grep <database>   # no row
```

### 11.3 If you already took it apart by hand

`uninstall` is built for this. A missing clone, a missing deploy root, a state
file this build can't parse — each is reported and the run continues rather
than stopping on the first thing that isn't there. The one case it can't finish
for you is a **missing clone with containers still running**: compose needs its
files, so it prints the `docker rm -f` and `docker volume rm` commands that
work without them, and you run those.

If you'd already deleted the deploy root before reading this, the leftovers to
check for by hand are exactly the four rows of the "what it removes" table
above minus the deploy root itself — most easily:

```bash
docker ps -a  --filter label=com.docker.compose.project=<name>
docker volume ls --filter label=com.docker.compose.project=<name>
ls /opt/infra/proxy/nginx/conf.d/<domain>.conf
ls /etc/cron.d/kvox-certs-<name>
```

## 12. Deploying a fork

You don't need to change anything in this CLI to deploy a fork. The
repository URL and ref are read from your own checkout's git remote (a fork
using `master` or `develop` as its default branch works with no `--ref`
needed), and the environment wizard's questions are parsed structurally from
*your fork's own* `infra/compose/.env.example`, not a list of field names
hardcoded into the CLI. In practice: clone your fork on the VPS, build
`kvox` from *that* checkout, and run `deploy install` from inside it — it
deploys your fork, at your fork's default branch, asking about your fork's
own environment variables, automatically.

## 13. Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| `install`/`doctor` fails on `gh-authenticated` | `gh auth status` is failing — the GitHub CLI isn't logged in, or its token expired. | Run `gh auth status` directly to see the reason, then `gh auth login --hostname github.com --git-protocol https`. `install`/`update` also run `gh auth setup-git` for you afterward, so plain `git` immediately picks up the same credential. |
| The install wizard shows only `Welcome › Domain › Resources › Review` — no Database, Secrets, OAuth or Admin step — and Review refuses to install rather than offering a confirm dialog | None of the wizard's three ways to read `infra/compose/.env.example` produced anything: the remote read failed (the Welcome screen names the reason — `gh` not installed, not logged in, no access to the repository, timed out, or an empty file), no checkout of the repository being deployed exists on this server or is the one the CLI is running from, and no template was bundled when this CLI was installed. Installing anyway would take the database, secrets and OAuth client from template defaults, so the wizard refuses instead — see [`apps/cli/README.md`](../../apps/cli/README.md#deploying-a-fork) and [`docs/specs/vps-deploy.md`](../specs/vps-deploy.md#61-where-the-template-file-comes-from-and-why-the-order-matters-issues-229-230-234-236). | Either fix the reason the Welcome screen gave for `gh` and re-open the wizard — `gh auth login --hostname github.com --git-protocol https` as **the same user running `kvox`**: `gh`'s login is per-user, so `sudo kvox` needs root's own `gh auth login`, separate from any account you logged in as yourself — or reinstall the CLI from inside a checkout of the repository actually being deployed (`sudo bash install.sh` from that checkout, or `KVOX_SRC=<path> sudo bash install.sh`) so `install.sh` bundles that repository's own template and the wizard needs no network call for it. |
| `required variable STACK_AGENT_TOKEN is missing a value` (or `DEPLOY_ROOT`), from `docker compose ... build` at **Build images** during `kvox deploy update` | The CLI on this server is older than the revision it just pulled (for example CLI 1.8.x against a revision whose `vps.compose.yml` requires both). Only a current CLI (1.10 or newer) records `DEPLOY_ROOT` and generates `STACK_AGENT_TOKEN`; the CLI is not updated by `kvox deploy update` (section 6). A CLI of `apps/cli` 1.10.2 or newer prints this explanation and the recovery commands after the compose output; an older one prints only the compose line. The failed run already moved `<deployRoot>/repo` to the new revision, so an older CLI's plain retry prints `Already at <sha>; nothing to do` and heals nothing. | As root: **1.** Update the CLI: `git -C /opt/infra/cli/<repo> pull --ff-only && bash /opt/infra/cli/<repo>/apps/cli/bootstrap-vps.sh --repo <owner>/<repo> --update`, then `kvox --version` (expect the version in `apps/cli/package.json`). **2.** Take a database backup (the update migrates; there is no automatic rollback). **3.** Re-run `kvox deploy update --force`; the current CLI records `DEPLOY_ROOT` and generates `STACK_AGENT_TOKEN` itself. `--force` is needed this once because the failed run was made by the older CLI, which left no `deployedHead`; once a CLI of 1.10.2 or newer has run, a failed update is retried with a plain `kvox deploy update`. *Fallback if the CLI cannot be updated:* add both to `<deployRoot>/.env` (`STACK_AGENT_TOKEN=$(openssl rand -hex 32)`, `DEPLOY_ROOT=<deployRoot>`; `repo/infra/compose/.env` is a symlink to it, section 9), then `kvox deploy update --force`. Nothing was built, migrated or restarted at **Build images**, so the previous containers keep serving. Maintenance mode is on only if you passed `--maintenance`; the next successful update turns it off. |
| `install`/`doctor` fails on `proxy-container` | No container publishes port 443, and no container named `proxy-nginx` (the default) is running. | Start the shared proxy: `cd /opt/infra/proxy && docker compose up -d`. If it runs under a different name, pass `--proxy-container <name>`. |
| You said yes to creating the database (section 3.2), but it reports `<user> may not create databases on this server` instead | The supplied role has no `CREATEDB` — the ordinary case on a managed or shared PostgreSQL instance, not a bug in the wizard. | Either create the database yourself with the `createdb -h ... -U ... <db>` command the wizard prints alongside the refusal, or have an administrator grant it first: `ALTER ROLE <user> CREATEDB;`, then answer the prompt again (or re-run `install`). Nothing was created or changed by the attempt itself. |
| Certificate issues, but the proxy fails to **reload** afterward even though `nginx -t` passed | The vhost binds `[::]` (IPv6) listeners, and this host — or the proxy container — has no IPv6 configured. `nginx -t` doesn't catch this; only the reload does, and it fails for every site behind that proxy, not just this one. | Enable IPv6 on the host, or re-render the vhost without it: `kvox deploy install --no-ipv6` (or `doctor`'s `proxy-ipv6` check names the same remedy ahead of time). |
| Certificate issuance fails with a message naming the domain and "did not answer" or "answered ... instead of the probe" | The ACME self-probe — a nonce written under the proxy's own webroot and fetched back over `http://<domain>/.well-known/acme-challenge/…` — didn't get its own nonce back, so Let's Encrypt's real HTTP-01 challenge would fail identically. The DNS record doesn't point here, or port 80 isn't reaching the proxy. | `doctor --domain <domain>` runs the same `dns-resolves`/`dns-points-here` checks standalone, naming both addresses (what the domain resolves to, and this server's own) so a stale record or a CDN in front of it is obvious. Nothing was requested from Let's Encrypt — the self-probe runs *before* any rate-limit budget is spent. |
| `install` fails creating or using the `devnet` Docker network | The network doesn't exist and something prevented `install` from creating it (a permissions issue, or it exists with an incompatible configuration from an unrelated project). | Create it directly: `docker network create devnet`, then re-run. `doctor`'s `docker-network-devnet` check reports the same remedy. |
| Two apps on the same box interfere with each other — one's `up -d` seems to replace the other's containers, or they can't both bind their proxy vhost | They share a compose **project name** (a deployment from before issue #119 has no `--name` recorded at all, and every such deployment on a box shared the single project name `compose`). | Give each app an explicit `--name` under the shared `--apps-root` (`kvox deploy status`/`update`/`doctor` all default to *the one* app installed there, and refuse — listing them — the moment there's more than one). Containers land as `<name>-api-1`, `<name>-web-1`, `<name>-nginx-1`; two different names never collide. |
| `docker compose` commands fail as if the command doesn't exist, or behave unexpectedly | The standalone `docker-compose` **v1** binary is installed instead of the Compose **v2 plugin** (`docker compose`, no hyphen). | `doctor`'s `docker-compose-v2` check catches this directly. Install the v2 plugin per Docker's current documentation; v1 is not a supported substitute anywhere in this pipeline. |
| Login redirects loop, or Google rejects the callback | `GOOGLE_CALLBACK_URL` disagrees with the domain you're actually serving. | It's **derived automatically** from the domain you gave during install (`https://<domain>/api/auth/google/callback`) unless you deliberately overrode it in the wizard's `--all` review. If you're seeing this, check the deployed `.env` and either fix it there or re-run the wizard for that key. |
| `install`'s Google OAuth step fails on `google-oauth-credentials` | Either the client id doesn't contain `.apps.googleusercontent.` at all — a project id or an API key pasted into the wrong field — or it does, but the pair Google was asked about isn't real, most often a secret copied from a different, or since-rotated, OAuth client. | Re-copy both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from the *same* client's own page in Google Cloud console. A well-formed id on a reserved TLD (RFC 2606 `.invalid`/`.test` — a deliberate placeholder) only **warns** and skips the check against Google entirely; Google being simply unreachable also **warns** rather than fails. Neither blocks the install. |
| Repeated `install` attempts start failing with a rate-limit error from Let's Encrypt | You burned the hourly/weekly certificate budget on earlier failed attempts (section 8). | Wait — retrying immediately makes it worse. Use `--staging` for everything except the attempt you actually intend to keep. |
| `install`/`doctor` reports the loopback port is already in use, by something that isn't this deployment | Another app on the same VPS is already bound to that port. | Pick a different port for this app with `APP_BIND_PORT` in its `.env` (or `--port` during install), or stop whatever's holding the port. `doctor`'s `bind-port-free` check is written not to flag this app's own already-running nginx as a conflict. |
| `update` (or `install`, or `doctor`) stops at preflight with `bind-port-owner`: `this deployment's stack runs under project <A> but this run would use <B>; a second stack would collide on port <port>` | The deployment's containers run under one compose project (for example `kvox`, from a server installed by the pre-platform CLI) while this run would pass another to `docker compose -p` (usually the legacy `compose`, or the folder name). Left alone, the run builds a second stack beside the live one and dies on the bind port the live stack holds (issue #745: CLI 1.10.5 started a parallel `compose` stack that way). `bind-port-owner` asks Docker which container, in any state, publishes the bind port and refuses a run whose project does not match, before anything is built. | Set the project that holds the port in `<deploy root>/.appctl-deploy.json` as `"composeProject": "<project>"` (read it with `docker inspect <app>-nginx-1 --format '{{index .Config.Labels "com.docker.compose.project"}}'`) and run again. If the containers named in the message are leftovers of another project, remove them from the deploy folder instead: `docker ps -aq --filter label=com.docker.compose.project=<P> --filter label=com.docker.compose.project.working_dir=<deployRoot>/repo/infra/compose \| xargs -r docker rm -f`, with `<P>` the stray project. The platform engine (CLI 1.10.6 and newer) takes the port holder's project as the deployment's own when it records `composeProject`, so this only needs doing by hand when the engine cannot decide. |
| `bind-port-owner` warns that `<container>` is a stopped leftover still configured to publish the port | A stopped container of another project in the deploy folder (typically left by an earlier run that failed) still carries the port binding. While this deployment's own nginx is running and holds the port, the new run cannot collide with it, so this is a warning, not a stop. | Remove it with the command in the warning (the `docker ps -aq --filter label=com.docker.compose.project=<P> --filter label=com.docker.compose.project.working_dir=<deployRoot>/repo/infra/compose \| xargs -r docker rm -f` form above). If this deployment's stack is stopped too, the same leftover blocks `update`: remove it or set `composeProject` as above. `doctor` also reports `stray-compose-stack` (a warning) for any container of another project started from the deploy folder. |
| `bind-port-owner` fails with `port <port> is promised to <container> (project <P>)` and the container is not this deployment's | Another application, or a stopped container of one, has the port in its configuration (running or not). | Choose another port with `--port` (or `APP_BIND_PORT` in `.env`), or `docker rm -f <container>` if it is not needed. |
| `install` stops at the **Start the stack** step saying the port "was free when it was chosen and is not free now" | Something took the port during the build/migrate/seed window — minutes, in a real install. The message names the container where Docker can say. | Free the port, or re-run with `--answer APP_BIND_PORT=<n>` to publish on another one. The port is **not** re-picked automatically on purpose: an external proxy or a DNS record may already point at the one you were given. This deployment's own containers are never treated as a collision, so `--resume` after a failed health step is unaffected. |
| `status`/health checks show the API healthy, but the site itself returns a bad gateway | The web container's own nginx and the shared proxy's upstream port have drifted out of agreement. | This is why `status` probes the frontend **separately** from `/api/health/ready` — an API-only health check would show green while the site is down. If you've modified `apps/web/nginx.conf` or `infra/nginx/nginx.conf` in a fork, check that they still agree on the port. |

## Summary checklist

- [ ] `kvox deploy doctor` run clean (or only recommended warnings) before starting
- [ ] `gh auth status` passes and the repository being deployed is visible to that account
- [ ] DNS A record for the domain points at this server, confirmed by `doctor --domain <domain>`
- [ ] Google OAuth redirect URI matches `https://<domain>/api/auth/google/callback` exactly
- [ ] External PostgreSQL reachable, with credentials `doctor`/`install`'s environment validation accepts (the database itself can be created by the wizard on request — section 3.2 — if it doesn't exist yet)
- [ ] First install run with `--staging` if this is a new domain or a first attempt on this server
- [ ] `kvox deploy install --domain <domain>` completed, including the external HTTPS verification step
- [ ] Logged in at `https://<domain>` as `INITIAL_ADMIN_EMAIL` — this, not the seed, is what creates the admin account
- [ ] Additional users added to the allowlist from the admin panel
- [ ] `kvox deploy status` reports healthy and current; `kvox deploy about` shows the expected revision
- [ ] Renewal cron installed — `ls /etc/cron.d/kvox-certs-*` lists this app. `install` writes it automatically when there isn't one; if it reported `Action required:` instead, run the `sudo install -m 644 …` line it printed (section 7). `doctor`'s `certificate-renewal` check passes
- [ ] `kvox deploy update` scheduled (cron or otherwise) if this server should track new releases automatically
- [ ] `<deployRoot>/logs/` reviewed for anything unexpected if any step above didn't go as described
- [ ] If you need to start over: `kvox deploy uninstall --dry-run` then `--confirm <name>` (the whole deployment, then install again) — never a hand-rolled `rm -rf`, which leaves the `.env`, the volumes, the vhost and the cron behind (section 11)
- [ ] To remove the **data** as well, add `--drop-database` / `--purge-storage`, each with its own typed confirmation of that resource's real name — and run `--dry-run` with them first to see the object counts and the database size you are consenting to (section 11.2.1)
