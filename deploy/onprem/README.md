# On-prem deployment stack

> **Setting up a new server? Start with [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md).** It is the one document that walks through everything in order (domain, Cloudflare, Windows server, install, updates). This file is the reference for the stack's files and for how the updater works.

Companion files for [DEPLOYMENT_ONPREM.md](../../DEPLOYMENT_ONPREM.md). Run these on the customer's server, not on your own machine (except the one-time `cloudflared tunnel create` step, which needs your Cloudflare login).

**Target server is Windows?** Start with [WINDOWS-INSTALL.md](WINDOWS-INSTALL.md) first — it gets Docker running headlessly inside WSL2, persistent across reboots with nobody logged in. Everything below then runs inside that Linux shell, unchanged.

## Files

- `docker-compose.yml` — app + local Postgres + Cloudflare Tunnel (uploaded documents live in the app's `files` volume). No host ports are published; `cloudflared` is the only path in.
- `.env.onprem.example` — template for the real `.env` you create on the server. Copy it, fill in generated secrets, never commit the filled-in version.
- `cloudflared/config.yml` — tunnel routing config template; needs a real tunnel ID and credentials file (see below).
- [../../.github/workflows/release-onprem.yml](../../.github/workflows/release-onprem.yml) — builds, pushes, and signs the image customers pull, triggered by pushing a `v*.*.*` git tag.
- `docker-compose.override.yml.example` — for testing on the host machine only, before touching Cloudflare Tunnel/DNS at all. Copy to `docker-compose.override.yml` (Compose merges it automatically) to expose the app at `http://localhost:8080` on the host only, then delete it again before going live.
- `Run-NeevDailyJob.bat` — the daily job (overdue ageing and interest); see "Daily job" below.
- `Run-NeevUpdateCheck.bat` + [AUTO-UPDATE-JOB.md](AUTO-UPDATE-JOB.md) — optional 15-minute job that installs approved updates without waiting for the nightly run.
- `update.sh` + `Update-NeevCMS.bat` — the one-click updater for a customer's server; see "Updating a customer's server" below. Each update also downloads that release's `backup.sh` and `restore.sh`.
- `backup.sh` + `Run-NeevBackup.bat` — the scheduled backups. Each backup is one encrypted `.neevbak` file holding the database, the documents and the settings, kept in `D:\NeevCMS\backups` and copied to any drive named `NEEVBACKUP`. See DEPLOYMENT-GUIDE.md, E4. `bash backup.sh --help` lists the options.
- `restore.sh` — puts a `.neevbak` back, on the same server or a new one (DEPLOYMENT-GUIDE.md, Part H).
- `installer/` — `NeevCMS-Setup.exe` and the scripts it runs: new server, reconnect after a Windows reinstall, restore, move from C: to D:. See [installer/README.md](installer/README.md).

## Test locally before wiring up internet access

Confirm the stack actually works before spending any time on Cloudflare/DNS:

```bash
cp docker-compose.override.yml.example docker-compose.override.yml
docker compose up -d
docker compose exec web npx prisma migrate deploy
docker compose exec web npx prisma db seed   # DEMO data and logins, for this local test only; set SEED_PASSWORD first, or note the password it prints
# open http://localhost:8080 in a browser on the host machine
rm docker-compose.override.yml   # remove before going live — no ports should be published in production
```

## Two placeholders used throughout this doc

- **`<customer-slug>`** — a short identifier for this customer (e.g. `acme`), used only so multiple customers' Cloudflare Tunnels are distinguishable in your dashboard (`neev-cms-acme`, `neev-cms-shreeconstructions`, ...). No other meaning — pick anything short and unique.
- **`<your-domain>`** — **your** domain (whatever you already use for your business/product), not the customer's. `cloudflared tunnel route dns` needs a DNS zone added to your own Cloudflare account, and every customer just gets a free subdomain under it: `<customer-slug>.<your-domain>`. **The customer does not need to own a domain at all** — if they don't have one (common), this is simply the answer: they never need one, everything hangs off a domain you already control.

## First-time setup on a new customer's server

```powershell
# 1) One-time, from your own machine — creates the tunnel and DNS record
cloudflared tunnel login
cloudflared tunnel create neev-cms-<customer-slug>
cloudflared tunnel route dns neev-cms-<customer-slug> <customer-slug>.<your-domain>

# 2) Copy the generated <TUNNEL_ID>.json credentials file into
#    deploy/onprem/cloudflared/ on the customer's server, then edit
#    cloudflared/config.yml with the real tunnel ID and hostname.

# 3) One-time, from your own machine — only needed once ever for your product,
#    not per customer. Skip if you already have license-private-key.jwk.json.
npx tsx scripts/license/generate-keypair.ts
# paste the printed public JWK into src/lib/license/public-key.ts and commit that.

# 4) Per customer, from your own machine — issue this deployment's license.
#    Never run this on the customer's server; the private key never leaves you.
npx tsx scripts/license/issue-license.ts --customer "<Customer Name>" --host <customer-slug>.<your-domain> --days 365

# 5) Cut the release this customer gets, from your own machine — only if the
#    version you want isn't already released. Triggers .github/workflows/release-onprem.yml.
git tag v1.2.0
git push origin v1.2.0

# 6) On the customer's server: fill in the env file
Copy-Item .env.onprem.example .env
# edit .env — generate NEXTAUTH_SECRET, CRON_SECRET and POSTGRES_PASSWORD
# fresh for this deployment, paste the contents of
# the license.jwt file from step 4 into LICENSE_TOKEN, and set IMAGE_TAG to
# the version from step 5 (e.g. "v1.2.0")

# 7) On the customer's server: authenticate to the private registry, once
#    (persists in the server's Docker credential store — not stored in .env)
docker login ghcr.io -u <your-github-username>
# password: a personal access token (classic) with only the read:packages
# scope (GitHub Packages does not accept fine-grained tokens) — generate it at
# github.com/settings/tokens, and give it a name that identifies which
# customer/server it's for, so you can revoke just that one if the
# relationship ends.

# 8) Bring the stack up — pulls the pinned image, never builds from source
docker compose pull
docker compose up -d

# 9) Create the database tables (and apply every later change, in order).
#    update.sh runs the same command.
docker compose exec web npx prisma migrate deploy
#    First install of a real customer: do NOT run `prisma db seed`. It loads a
#    demo company, demo projects and demo logins. Create the first App Developer
#    with the command in DEPLOYMENT-GUIDE.md, step D7.
```

Verify `https://<customer-slug>.<your-domain>/api/health` responds before considering the deployment live.

## Updating a customer's server (one click)

Two small files do this, and neither contains anything secret. The launcher (`Update-NeevCMS.bat`) lives on Windows and is the only file you install by hand. It **downloads `update.sh` for the version being installed** into the app folder every time, so the server always runs the updater that belongs to that release (the previous copy is kept as `update.sh.previous`). If the download fails it uses the copy already on the server and says so.

**Set it up once, on the customer's server:**

1. **Find the app folder** *(Ubuntu window)*. It's the folder holding `docker-compose.yml` and `.env`:
   ```bash
   docker compose ls
   ```
   The `CONFIG FILES` column shows something like `/home/ankur/neev-cms/docker-compose.yml`; the app folder is everything before `/docker-compose.yml`.
2. **`update.sh` needs no manual step** — the launcher fetches it. (Only if the server has no internet access to GitHub: copy it in from Windows through `\\wsl$\Ubuntu\home\<linux-user>\neev-cms` in File Explorer, or download it yourself:
   ```bash
   cd /home/ankur/neev-cms        # the folder from step 1
   curl -fsSL -o update.sh https://raw.githubusercontent.com/apgosar/friends-conman-system/<tag-or-commit>/deploy/onprem/update.sh
   bash -n update.sh && ls -l update.sh .env docker-compose.yml   # all three must be listed
   ```
   The automatic download only works while the repository is public; otherwise copy the file over. It always comes from the release tag, never from `main`, so the customer runs a version you've reviewed.)
3. **Put `Update-NeevCMS.bat` on the Windows side** (`C:\NeevCMS\`, with a Desktop shortcut called "Update Neev CMS"). Open it in Notepad once and set `DISTRO` (the name from `wsl -l -v`) and `APPDIR` (the folder from step 1; an absolute path such as `/home/ankur/neev-cms` is safest). Leave `WSLUSER` empty unless the app was installed under a different Linux user than the distro's default (then set it, for example to `root`).
4. **Dry-run it** (see below), then hand it over.

The launcher prints a specific message if `APPDIR` can't be opened, the version isn't valid, or `update.sh` can't be found or downloaded, so a wrong setup is obvious rather than silent.

**Existing servers:** the launcher itself is not self-updating. After a release that changes `Update-NeevCMS.bat`, replace the copy on the server once; from then on `update.sh` stays current by itself.

The customer double-clicks the `.bat` (or runs `Update-NeevCMS.bat v1.2.0`), types the release tag you gave them (for example `v1.2.0`; `1.2.0` works too), confirms, and waits a few minutes. The script:

1. checks Docker, `.env` and that the database container is running;
2. asks for the tag, and refuses a downgrade unless they type `DOWNGRADE`;
3. **downloads the new image first** — if that fails (wrong tag, registry login, network) nothing running is touched;
4. backs up the database to `backups/` (gzipped SQL; the last 10 are kept);
5. applies database migrations with `prisma migrate deploy`, run from the **new** image. If a migration cannot be applied (for example two active sales on one unit) it stops here with a plain message, before the app is touched; the first time on an older install it first records the existing database as the starting point (`migrate resolve --applied 0_init`);
6. switches only the `web` container to the new tag and records it in `.env`;
7. waits for the health check and **rolls back to the previous tag automatically** if the new version doesn't come up;
8. runs any **one-time data conversion** the release ships with, once per server (see "One-time data conversions" below);
9. prints the license status, checks the public URL, and removes old images.

Every run writes a log to `update-logs/` that the customer can send you. The app is unavailable for about a minute during step 6.

**What it deliberately does not do**
- It doesn't change `docker-compose.yml` or add settings to `.env`. If a release needs either, tell the customer separately (the new `update.sh` is fetched automatically). A missing required setting makes the new version fail its health check, so the script rolls back rather than leaving a broken app.
- It doesn't update Postgres or `cloudflared`.
- It doesn't move a server that still runs MinIO (installed before v0.0.42) to the `files` volume. That is a one-time `switch-to-local-storage.sh`; see `DEPLOYMENT-GUIDE.md`, Part F.
- Database changes are Prisma migrations (`prisma/migrations`). **Never edit a migration that has shipped**; add a new one (`npx prisma migrate dev --name what_changed`). Anything Prisma cannot express in `schema.prisma` (partial indexes, CHECK constraints) goes in the migration SQL.

**One-time data conversions**

Some releases change what *existing* records mean. v0.0.3, for example, retired the old unit, sale and demand statuses. A schema migration changes structure, and can fix values with SQL, but a larger conversion is easier as a script, so such a release carries a small conversion and the updater runs it:

- The Dockerfile compiles each conversion into the image as `/app/data-migrations/NNN-name.js` (minified; `scripts/` and `src/` are never shipped). Nothing is copied to the server by hand.
- Once the new version is healthy, the updater runs every conversion in the image that this server hasn't run yet, in name order, in a throwaway container of the new image.
- Each success is recorded in `data-migrations.applied` in the app folder, so it runs once per server. A failed one is **not** recorded. The app stays on the new version (switching back would not undo a half-finished conversion), the updater says so and exits with an error, and running it again with the same tag retries. If it keeps failing, the step 4 backup is the way back: restore it (below) and set `IMAGE_TAG` in `.env` back to the old tag.
- To run one by hand: `docker compose run --rm --no-deps web node /app/data-migrations/<name>.js`. That doesn't write the ledger, so the next update runs it once more, which is harmless.

A fresh install needs nothing. Conversions do nothing on a database that never held old data, and the first update on a new server just runs each one once.

**Adding one in a future release:** write the script under `scripts/`, then add an esbuild line for it to the Dockerfile with the next `NNN-` prefix (the existing line is the template). The rule is **safe to repeat, and safe on a database that never needed it**; the ledger avoids repeats but is not what makes them safe. There is no transaction around a conversion, so test it on a copy of real data first. Scripts that write through the shared Prisma client should set `process.env.NEEV_SKIP_AUDIT = '1'` first (see `scripts/migrate-lifecycle-statuses.ts`), otherwise the audit hook prints an error for every row.

**Before you rely on it:** run it once on the real server with the tag that's *already installed*. That's a safe dry run — it downloads (a no-op), backs up, checks the schema and health, and changes nothing apart from running a data conversion that is still pending — and it proves the registry login, the backup and the WSL hand-off work before a real release depends on them.

**Restoring a backup** (vendor only, for example after a failed update that had already changed the database): stop the app, restore, start it again.

```bash
docker compose stop web
gunzip -c backups/<file>.sql.gz | docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose start web
```

If the backup was taken before a data conversion ran, also delete that conversion's line from `data-migrations.applied` (or the whole file), so the next update runs it again.

## Daily job (overdue ageing, interest and payment reminders)

The app posts each late demand's interest once a day, moves overdue demands to their bucket, and sends the weekly payment reminders (7, 14, 21... days after a demand was raised, while anything on it is outstanding; email and WhatsApp to each buyer who agreed to messages, with the demand letter). Something has to start that job: `Run-NeevDailyJob.bat` does, using the app's own `CRON_SECRET` (nothing to type in).

1. Put `Run-NeevDailyJob.bat` next to `Update-NeevCMS.bat` (`C:\NeevCMS\`) and set `DISTRO` and `APPDIR` the same way.
2. Run it once by hand: it prints the app's answer (`200`) and `Daily job done.`
3. **PowerShell (Admin)**: schedule it for 00:30 every day, whether or not anyone is logged in (the same kind of task as the WSL keep-alive in WINDOWS-INSTALL.md):
   ```powershell
   schtasks /create /tn "Neev CMS daily job" /tr "C:\NeevCMS\Run-NeevDailyJob.bat" /sc daily /st 00:30 /ru "<local-admin-username>" /rp "<that-account's-password>" /rl highest /f
   ```

4. **Make a missed run catch up** (`schtasks /create` can't set this, so use the GUI; redo it if you recreate the task): `taskschd.msc` → Task Scheduler Library → `Neev CMS daily job` → right-click → **Properties**:
   - **Settings** tab → tick **"Run task as soon as possible after a scheduled start is missed"**.
   - **Conditions** tab → untick **"Stop if the computer switches to battery power"**, then **"Start the task only if the computer is on AC power"** (a UPS blip must not skip the run).
   - **OK**, and enter the account's password when asked.

**If the server was off (or asleep) at 00:30.** With step 4, Windows starts the job shortly after the server is back on. WSL and the app take a few minutes to come up after a start, so the .bat tries again up to 4 times, 5 minutes apart, before it gives up. Without step 4 the run is skipped and the job runs at the next 00:30. Either way nothing is lost, only delayed: interest is worked out for every day from the payments (a missed day is posted by the next run, at the same amounts), the overdue buckets are counted from the due dates, and a reminder that fell due is sent by the next run, on its usual weekly day after that. A day the server was off is therefore not lost: the next run posts every missed day's interest and sends any reminder that was due.

**Checking it** (the full set of commands is in [DEBUGGING.md](DEBUGGING.md), section 9). Every run adds a line to `C:NeevCMSdaily-job.log` (date, time, exit code and the app's answer, for example `200 {"success":true,"message":"Daily job complete: 42 demands checked, 3 reminded (6 messages)"}`). Exit code `0` is a good run, `1` means the app answered with an error or could not be reached, `91` means `APPDIR` is wrong. Windows keeps the last result too: `schtasks /query /tn "Neev CMS daily job" /v /fo list`. The app's own log has a `Daily job complete` line per run (and `Daily cron failed` with the reason if it failed): `docker compose logs web --since 24h | grep -i "daily"` in WSL. The reminders themselves are on the Communications page (type Payment Reminder), with their status and Retry.

## Remote updates (approve in the app, the daily job installs)

Nothing is ever updated automatically. The approver names a version in **Settings → Server Update**; at its next run the daily job asks the app what is approved, installs it with the same `update.sh` as a manual update (backup, database changes, health check, roll-back), and the app e-mails the result with the end of the output.

- **Who may approve:** only the App Developer whose sign-in e-mail is `UPDATE_APPROVER_EMAIL` in the server's `.env`. Blank means the feature is off, and also holds back an approval that is waiting. Nobody else sees the card. Keep that account's password strong, and remember that another App Developer who can reset passwords could take it over.
- **Where the result goes:** `UPDATE_NOTIFICATION_EMAIL`, so the sign-in e-mail need not be a real or watched mailbox (several addresses: separate with commas). Blank means it goes to the approver's sign-in e-mail.
- **What can be approved:** a release newer than the installed one. A version that does not exist fails that night and is reported.
- **One approval, one attempt.** A failed update is not tried again until it is approved again. **Cancel Approval** works until the daily job has started on it.
- **The e-mail** uses the app's own mail settings. If the app is down (a roll-back also failed), the result waits in `update-report.pending` in the app folder and is sent by the next run. An update that never reports is marked failed (or installed, if that version is running) after 2 hours, at the next run.
- **Still by hand on the server:** changes to `docker-compose.yml`, `.env` or the `.bat` files, a downgrade, and renewing the registry login.

**Set it up once:**

1. Add two lines to `.env` in the app folder *(Ubuntu window)*: `UPDATE_APPROVER_EMAIL="login@example.com"`, the e-mail that person signs in with, and `UPDATE_NOTIFICATION_EMAIL="inbox@example.com"`, a mailbox that is read.
2. Update once by hand (`Update-NeevCMS.bat`) to a release that has this feature. That also restarts the app with the new setting.
3. Replace `C:\NeevCMS\Run-NeevDailyJob.bat` with that release's copy and set `DISTRO`, `APPDIR` and `WSLUSER` again. The scheduled task stays as it is.
4. Run it once by hand: after `Daily job done.` it prints `No update has been approved.`, and Settings shows when the server last checked.

To install at once instead of waiting for the night, run the daily job by hand (it is safe to run twice in a day).

## ⚠ One-time: lock down the package's visibility

The first time `release-onprem.yml` runs, it creates a new GHCR package (`ghcr.io/apgosar/friends-conman-system`). **A freshly created GHCR package can default to public visibility even when the parent repo is private** — GHCR's visibility is a separate setting from the repo's. Before shipping this to any customer, go to the package's settings (from the repo page: right sidebar → Packages → the package → Package settings, or `github.com/users/apgosar/packages/container/friends-conman-system/settings`) and confirm/set it to **Private**. Do this after the very first tag push, before you rely on it being private.

## Notes

- `web` carries both `build:` (local testing, from the repo's root [Dockerfile](../../Dockerfile)) and `image:` (real deployments, pulled from GHCR — see steps 5–8 above and [DEPLOYMENT_ONPREM.md](../../DEPLOYMENT_ONPREM.md) §1). Real customer deployments should only ever run `docker compose pull`, never `docker compose build`.
- Uploaded documents are kept on disk: the env template sets `STORAGE_PROVIDER="local"` and `LOCAL_STORAGE_DIR="/data/files"`, and `docker-compose.yml` mounts the `files` volume there (the container's root is read-only). Back this volume up with the database (`DEPLOYMENT-GUIDE.md`, E4). Cloud still uses GCS — see [src/lib/deployment-config.ts](../../src/lib/deployment-config.ts).
- License checks are cached in-process for ~15 minutes (`src/lib/license/verify.ts`), so renewing a license means updating `LICENSE_TOKEN` in `.env` and restarting the `web` container (`docker compose up -d web`), not just editing the file. `/api/health` is exempt from the license gate so uptime monitoring keeps working even on an expired deployment; every other route (pages and API) blocks once the grace period ends. See [DEPLOYMENT_ONPREM.md](../../DEPLOYMENT_ONPREM.md) §4 for the full design.
- Distroless/shell-less runtime images were considered for extra hardening but skipped for now — Puppeteer/Chromium's shared-library requirements make that a nontrivial change on its own, and it wouldn't meaningfully raise the bar against an operator who already has `docker exec` access to the host. Read-only root filesystem + dropped capabilities (already in `docker-compose.yml`) are the practical hardening at this layer.
