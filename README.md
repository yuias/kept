# kept

A single-user-ish, Keep-like notes app. Notes are markdown, organized into a
folder tree and labels, with pin/archive/trash, search, and pasted or
URL-imported images stored as WebP.

![Notes grid with pinned notes, folders and labels](docs/screenshot.png)

Markdown shortcuts format the note as you type:

![Typing a heading, a task list, bold text, inline code and a quote](docs/demo.gif)

## Stack

- Svelte 5 SPA (`src/client`) served as static assets.
- Hono running on Cloudflare Workers (`src/worker`) for the API.
- Cloudflare D1 (SQLite) for notes, folders and labels.
- Cloudflare R2 for images.
- Built with `@cloudflare/vite-plugin`, pnpm, TypeScript in strict mode.

Authentication is delegated entirely to Cloudflare Access: the app itself
never handles credentials, and there is no login screen of its own.

## Development

Requires Node >= 22.13 (the test suite uses `node:sqlite` without a flag).

```sh
pnpm install
pnpm run setup      # copies wrangler.example.jsonc -> wrangler.jsonc and .dev.vars.example -> .dev.vars
pnpm db:migrate      # applies migrations/*.sql to the local D1 database
pnpm dev             # http://localhost:5173
```

`pnpm run setup` never overwrites files that already exist, so it is safe to
run again. `wrangler.jsonc` and `.dev.vars` are git-ignored because they hold
account-specific values; only the two `*.example.*` templates are tracked.

Locally there is no Cloudflare Access in front of the Worker. When
`import.meta.env.DEV` is true, every request is treated as a fixed
development identity (`dev@localhost`). To exercise the signed-out code
paths, send `x-dev-anonymous: 1`:

```sh
curl -H 'x-dev-anonymous: 1' http://localhost:5173/api/me
```

Other useful scripts:

```sh
pnpm check     # svelte-check plus a Worker type-check
pnpm test      # vitest
pnpm build     # emits dist/ (client assets and the Worker bundle)
pnpm preview   # runs the production build under workerd
```

## Deployment

1. **Log in to Cloudflare.**

   ```sh
   pnpm exec wrangler login
   ```

2. **Create the D1 database and R2 bucket, then fill in the id.**

   ```sh
   pnpm exec wrangler d1 create kept-db
   pnpm exec wrangler r2 bucket create kept-images
   ```

   Paste the printed `database_id` into `wrangler.jsonc`'s
   `d1_databases[0].database_id`. That file is git-ignored, so the id never
   reaches the repository. If you change anything in `wrangler.jsonc` that is
   not environment-specific (compatibility date, routing, bindings), mirror
   the change into `wrangler.example.jsonc` too, since wrangler config files
   cannot interpolate environment variables.

3. **Apply migrations to the remote database.**

   ```sh
   pnpm db:migrate:remote
   ```

4. **Deploy.**

   ```sh
   pnpm run deploy
   ```

   Until the Access secrets below are set, the deployed Worker fails closed
   with a 500 on every request rather than silently allowing traffic through.

5. **Set the three required secrets.**

   ```sh
   pnpm exec wrangler secret put ACCESS_TEAM_DOMAIN   # https://<team-name>.cloudflareaccess.com
   pnpm exec wrangler secret put ACCESS_POLICY_AUD    # the Access application's AUD tag
   pnpm exec wrangler secret put ALLOWED_EMAILS       # comma-separated allowlist; see Access below
   pnpm run deploy
   ```

   Create the Access application first (see [Access](#access) below); its
   Overview page shows the AUD tag. These three values are account-specific,
   so they are never written into `wrangler.jsonc`; `secrets.required` there
   only declares their names, which is what lets `wrangler types` generate
   without them being set yet, and makes `wrangler deploy` refuse to run
   while any are missing.

## Access

kept relies on Cloudflare Access to authenticate every request to the host;
there is no anonymous or bypass path anywhere, including for images
(`/img/*`) and raw markdown export (`/raw/*`).

1. In the Zero Trust dashboard, under **Access > Applications**, create one
   **Self-hosted** application:
   - Application domain: `kept.example.com` (the Worker's custom domain).
   - Policy: `Allow`, with the emails you want to let in.
2. Set `workers_dev: false` (already set in `wrangler.example.jsonc`). The
   `*.workers.dev` route is not covered by Access, so leaving it enabled
   would be an unauthenticated way into the Worker.
3. The secret `ALLOWED_EMAILS` must exist for `wrangler deploy` to succeed
   (it is declared in `secrets.required`), but its content is a second,
   optional check inside the Worker itself, on top of the Access policy: a
   comma-separated list of emails, lower-cased for comparison. **A value with
   no addresses in it (empty, or only whitespace/commas) allows every email
   that Access has already verified** — in that case the Access policy above
   is the only gate. Give it actual addresses only if you want the Worker to
   reject some Access-verified emails that the Access policy itself lets
   through.
4. However you sign in, the Worker only ever sees the JWT's `email` claim, so
   `ALLOWED_EMAILS` and note ownership do not depend on which identity
   provider was used.

### Stale sessions

A session can be one Access considers valid but the Worker refuses: after a
signing-key rotation or a team domain rename, a browser's existing
`CF_Authorization` cookie still gets past Access, but the token's `iss` no
longer matches what `ACCESS_TEAM_DOMAIN` expects, so `auth.ts` rejects it.
Reloading does not help, since Access keeps presenting the same cookie as
valid. The only way out is signing out. `/api/me` reports this case as
`stale: true`, and protected routes return 401 `session_stale`; the UI shows
a sign-out link rather than a sign-in link in this state.

## Install on a phone

Open the site in the phone's browser and sign in through Access, then use
Add to Home Screen (Safari's share sheet, or Chrome's menu). The home-screen
app opens without browser chrome but has no offline support. On iOS it keeps
its own sign-in, separate from Safari, so the first launch asks for the Access
login again.

The icons are generated placeholders. To change them, edit
`scripts/generate-icons.mjs` and run `node scripts/generate-icons.mjs`, or
replace the files in `public/` (`icon-192.png`, `icon-512.png`,
`apple-touch-icon.png` and `icon.svg`).

## Trash retention

Trashed notes are deleted for good once they have been in the trash longer
than the owner's retention. It is a per-user setting on the Settings page:
30 days by default, and "Never" turns the purge off for that user.

A daily Cron Trigger, `0 18 * * *` (JST 03:00), applies each user's setting.
Images are not deleted: the purge removes note rows only, and the R2 objects
stay in `kept-images`.

Deployments that predate this feature must copy the new cron entry from
`wrangler.example.jsonc` into their `wrangler.jsonc`'s `triggers.crons` and run
`pnpm run deploy`; otherwise nothing is purged. The string must equal
`TRASH_PURGE_CRON` in `src/worker/scheduled.ts`. Any other cron still runs the
backup, so a customized backup schedule keeps working.

To try it locally, backdate a trashed note and trigger the purge cron through
`wrangler dev`:

```sh
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+18+*+*+*"
```

## Backup

A Cron Trigger wakes the `scheduled` handler, which polls D1's export API for
a signed URL and writes its contents to R2 as `backups/YYYY-MM-DD.sql`. The
signed URL is valid for one hour, so it is spent as soon as it is issued.

**Only the D1 database is exported. Images in the `kept-images` R2 bucket are
not backed up by this mechanism.**

### Setup

```sh
pnpm exec wrangler r2 bucket create kept-backups
pnpm exec wrangler secret put D1_EXPORT_API_TOKEN   # needs D1:Edit, not D1:Read
pnpm run deploy
```

The export is a `POST` that generates a dump, so the token needs `D1 : Edit`
rather than read access; a `D1 : Read`-only token gets a 401 `Authentication
error` from `.../export`.

`CLOUDFLARE_ACCOUNT_ID` and `D1_DATABASE_ID` live in `wrangler.jsonc`'s
`vars`. The export API is reached over plain HTTP, which the `DB` binding
does not expose, so the ids have to be repeated there even though
`D1_DATABASE_ID` already matches `d1_databases[0].database_id`.

### Schedule and retention

| Setting  | Location                                       | Default                |
| -------- | ----------------------------------------------- | ----------------------- |
| Interval | `wrangler.jsonc`'s `triggers.crons`             | `0 21 * * SUN`           |
| Retention| `wrangler.jsonc`'s `vars.BACKUP_RETENTION_DAYS` | `56` (8 weeks)          |

Both are deploy-time settings, so changing either needs `pnpm run deploy`.

Cron Triggers are evaluated in UTC. `0 21 * * SUN` is JST Monday 06:00 —
writing the JST time directly would land the schedule on the wrong weekday.
Cloudflare also numbers weekdays `1 = Sunday` through `7 = Saturday`, one off
from most cron implementations; `0` is rejected outright with `invalid cron
string [code: 10100]`, so the day is spelled out (`SUN`) to sidestep both
issues.

The retention is stamped onto each object as `expiresAt` custom metadata at
write time, and cleanup only looks at that stamp. A change to
`BACKUP_RETENTION_DAYS` therefore never reaches backwards into backups that
already exist: shortening it does not delete anything early, and lengthening
it does not extend anything already written.

### Noticing a failure

Cloudflare does not notify on a failed Worker or Cron Trigger — nothing added
means a failure is silent. Two places carry the evidence:

- The dashboard's **Cron Events** (the last 100 invocations).
- **Workers Logs** (7-day retention); search for `backup failed`.

For a push notification, ping a dead man's switch such as Healthchecks.io
from the end of the handler. That is also the only way to catch the case
where the cron never fired at all.

### Checking locally

`wrangler dev` exposes a route that triggers `scheduled`:

```sh
curl "http://localhost:8787/cdn-cgi/handler/scheduled"
```

A local run writes under the `dev-backups/` prefix, so it never mixes with
production backups. The export API still targets the remote production
database regardless, which is why `.dev.vars`'s `D1_EXPORT_API_TOKEN` is
empty by default.

### Restore

```sh
pnpm exec wrangler r2 object get kept-backups/backups/2026-08-31.sql --remote --file=restore.sql
pnpm exec wrangler d1 execute kept-db --remote --file=restore.sql
```

Separately, D1 has Time Travel enabled at all times (30 days on paid plans, 7
on the free plan): `wrangler d1 time-travel restore` can roll the database
back to any point within that window. That restore is destructive and leaves
no copy behind, unlike restoring from an R2 backup, so treat the two as
complementary rather than interchangeable.

## Limits

- A note's title is capped at 1000 characters and its body at 512 KB, to stay
  well under D1's 2 MB row limit once the derived plain-text copy is added.
- Search matching uses `instr(lower(...), lower(?))` rather than `LIKE`,
  because D1 rejects `LIKE` patterns over 50 bytes (about 16 CJK characters).
- A folder tree can be at most 8 levels deep.
- Images are capped at 8 MB on upload and are re-encoded to WebP in the
  browser before being stored; there is no image deletion or garbage
  collection for them.
