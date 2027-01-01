# Automatic Approved-Update Check Job (Every 15 Minutes)

By default, an update approved in **Settings → Server Update** waits until the nightly `Run-NeevDailyJob.bat` runs (00:30).

This guide sets up a second lightweight scheduled job that runs **every 15 minutes**:
- If **no update is approved** in Settings, it exits immediately (~1 second) without touching the running app.
- If **an update is approved**, it downloads that release's `update.sh`, backs up the database, applies migrations, switches the `web` container, verifies health (or rolls back automatically), and e-mails the result.
- Protected by both **Windows Task Scheduler ("Do not start a new instance")** and a **Linux `flock` lockfile (`.update-check.lock`)**, so two runs can never overlap even if a Docker image pull takes several minutes.
- Safe to run alongside `Run-NeevDailyJob.bat` — the app claims an approval atomically, so it is only ever installed once.
- Never runs during a backup (`Run-NeevBackup.bat`): while one is being made, the approval is left for the next check.

> **Installed with `NeevCMS-Setup.exe`?** This task already exists ("Neev CMS update check", every 15 minutes), with distro `NeevCMS`, app folder `/home/neev/neev-cms` and the launchers in `D:\NeevCMS`. Only the remote-update settings in `.env` are needed (Prerequisites, point 1; the customer kit can carry them). Skip Part 1.

---

## Prerequisites

Make sure remote updates are already configured on the server (from [README.md](README.md#remote-updates-approve-in-the-app-the-daily-job-installs)):
1. `.env` in your WSL app folder contains `UPDATE_APPROVER_EMAIL` (and optionally `UPDATE_NOTIFICATION_EMAIL`).
2. `update.sh` in your WSL app folder supports `--approved` (any release from `v0.0.74` onward).
3. You know the local Windows Administrator username and password used to run scheduled tasks.

---

## Part 1 — Windows Server + WSL2 Setup (Standard On-Prem)

### Step 1: Confirm your WSL distro name and app folder

Open **PowerShell** on the Windows server and run:

```powershell
wsl -l -v
```

Note the exact distro name (usually `Ubuntu`).

Next, find the exact app folder inside WSL (the folder containing `docker-compose.yml`, `.env`, and `update.sh`):

```powershell
wsl -d Ubuntu -e bash -c "docker compose ls"
```

Look at the `CONFIG FILES` column — for example `/home/ankur/neev-cms/docker-compose.yml`.
Your `APPDIR` is everything before `/docker-compose.yml` (e.g. `/home/ankur/neev-cms`).

Verify all three required files exist in that folder and that `update.sh` supports `--approved`:

```powershell
wsl -d Ubuntu -e bash -c "cd /home/ankur/neev-cms && ls -l docker-compose.yml .env update.sh && grep -q -- --approved update.sh && echo 'OK: --approved supported'"
```

*(Replace `Ubuntu` and `/home/ankur/neev-cms` with your actual values if different.)*

---

### Step 2: Place `Run-NeevUpdateCheck.bat` in `C:\NeevCMS\`

Copy [Run-NeevUpdateCheck.bat](Run-NeevUpdateCheck.bat) from this repository into `C:\NeevCMS\Run-NeevUpdateCheck.bat` (right next to `Update-NeevCMS.bat` and `Run-NeevDailyJob.bat`).

If you are creating it directly on the server instead of copying, open **PowerShell (Admin)** and run:

```powershell
New-Item -ItemType Directory -Force -Path "C:\NeevCMS" | Out-Null
notepad "C:\NeevCMS\Run-NeevUpdateCheck.bat"
```

Paste the full contents of `deploy/onprem/Run-NeevUpdateCheck.bat`, then edit lines 9–11 to match your server (same values as your `Run-NeevDailyJob.bat`):

```bat
set "DISTRO=Ubuntu"
set "APPDIR=/home/ankur/neev-cms"
set "WSLUSER="
```

- `DISTRO` — exact name from `wsl -l -v` (e.g. `Ubuntu`).
- `APPDIR` — absolute path from Step 1 (e.g. `/home/ankur/neev-cms`). Using an absolute path is safer than `~/neev-cms` when running under Task Scheduler.
- `WSLUSER` — leave blank to use the distro's default user, or set it (e.g. `ankur` or `root`) if Docker/the app folder belongs to a specific Linux user.

Save and close Notepad.

---

### Step 3: Dry-run the script by hand

Open **PowerShell (Admin)** and run:

```powershell
C:\NeevCMS\Run-NeevUpdateCheck.bat
echo "Exit code: $LASTEXITCODE"
```

**Expected output** (when no update is currently approved):
```text
No update has been approved.
Exit code: 0
```

Verify the log file was created:

```powershell
Get-Content "C:\NeevCMS\update-check.log" -Tail 10
```

Also open **Settings → Server Update** in the Neev CMS web app and confirm the **"Last checked"** timestamp updated to just now.

> **Troubleshooting exit codes:**
> - `0` — Success (either no update approved, or update installed cleanly).
> - `91` — `APPDIR` could not be opened. Check `APPDIR` and `WSLUSER` in `Run-NeevUpdateCheck.bat`.
> - `1` — Docker or the `web` container was not reachable, or the update itself failed (check `C:\NeevCMS\update-check.log` and `update-logs/` inside WSL).

---

### Step 4: Create the 15-minute Windows Scheduled Task

Open **PowerShell as Administrator** (right-click PowerShell → **Run as administrator**) and run:

```powershell
schtasks /create `
  /tn "Neev CMS update check" `
  /tr "C:\NeevCMS\Run-NeevUpdateCheck.bat" `
  /sc minute `
  /mo 15 `
  /ru "<local-admin-username>" `
  /rp "<that-account's-password>" `
  /rl highest `
  /f
```

Replace:
- `<local-admin-username>` — the exact Windows username used for `Neev CMS daily job` (for example `.\Administrator` or `DESKTOP-XXXX\Ankur`).
  - If you aren't sure what username the existing daily job uses, check with:
    ```powershell
    schtasks /query /tn "Neev CMS daily job" /v /fo list | Select-String "Run As User"
    ```
- `<that-account's-password>` — that Windows account's password.

**Expected output:**
```text
SUCCESS: The scheduled task "Neev CMS update check" has been successfully created.
```

---

### Step 5: Configure overlap protection and power settings (Important)

`schtasks /create` cannot set overlap or battery/UPS policies, so configure them once in Task Scheduler:

1. Press `Win + R`, type `taskschd.msc`, and press **Enter**.
2. Click **Task Scheduler Library** in the left pane.
3. Find **`Neev CMS update check`**, right-click it, and click **Properties**.
4. Go to the **General** tab and confirm:
   - **"Run whether user is logged on or not"** is selected.
   - **"Run with highest privileges"** is ticked.
5. Go to the **Conditions** tab:
   - Untick **"Stop if the computer switches to battery power"**.
   - Untick **"Start the task only if the computer is on AC power"** (prevents a UPS blip from skipping checks).
6. Go to the **Settings** tab:
   - Tick **"Run task as soon as possible after a scheduled start is missed"**.
   - Set **"Stop the task if it runs longer than:"** to **`1 hour`** (default is 3 days; 1 hour ensures a hung network call never blocks future runs).
   - At the bottom, set **"If the task is already running, then the following rule applies:"** to **`Do not start a new instance`**.
7. Click **OK** and enter the Windows account password when prompted.

---

### Step 6: Verify the scheduled task runs cleanly

Trigger one manual run through Task Scheduler from **PowerShell (Admin)**:

```powershell
schtasks /run /tn "Neev CMS update check"
```

Wait 10 seconds, then check the task status and last result:

```powershell
schtasks /query /tn "Neev CMS update check" /v /fo list | Select-String "TaskName|Status|Last Run Time|Last Result|Next Run Time"
```

Confirm:
- `Last Result:` is **`0`**
- `Next Run Time:` is **15 minutes** after `Last Run Time`

Check the log file:

```powershell
Get-Content "C:\NeevCMS\update-check.log" -Tail 15
```

---

### Step 7: End-to-end test with an approved version

1. Sign in to Neev CMS as the `UPDATE_APPROVER_EMAIL` App Developer.
2. Go to **Settings → Server Update**.
3. Enter a valid newer release tag (for example `v0.0.79`) and click **Approve Update**.
4. Wait up to 15 minutes (or run `schtasks /run /tn "Neev CMS update check"` to trigger immediately).
5. Verify:
   - The app updates to the approved tag.
   - You receive the confirmation e-mail at `UPDATE_NOTIFICATION_EMAIL`.
   - `C:\NeevCMS\update-check.log` shows exit code `0`.

---

## Managing & Troubleshooting the Windows Task

Run any of these in **PowerShell (Admin)**:

```powershell
# View task status and next run time
schtasks /query /tn "Neev CMS update check" /v /fo list

# Trigger an immediate check (without waiting 15 minutes)
schtasks /run /tn "Neev CMS update check"

# Pause the 15-minute job temporarily
schtasks /change /tn "Neev CMS update check" /disable

# Resume the 15-minute job
schtasks /change /tn "Neev CMS update check" /enable

# Remove the 15-minute job completely
schtasks /delete /tn "Neev CMS update check" /f

# View the latest check logs
Get-Content "C:\NeevCMS\update-check.log" -Tail 30

# View detailed update logs inside WSL (created whenever an actual update runs)
wsl -d Ubuntu -e bash -c "ls -lt /home/ankur/neev-cms/update-logs | head -5"
```

> **Note on log size:** `Run-NeevUpdateCheck.bat` automatically rotates `C:\NeevCMS\update-check.log` to `C:\NeevCMS\update-check.log.old` once it exceeds 512 KB, so disk usage stays capped at ~1 MB.

---

## Part 2 — Native Linux Server Setup (Alternative, if not using Windows/WSL)

If you run Neev CMS directly on a Linux server (no Windows Task Scheduler), use `cron` with `flock`:

### Step 1: Open the crontab of the user that owns the app folder and Docker access

```bash
crontab -e
```

### Step 2: Add this line at the bottom (replace `/home/ankur/neev-cms` with your actual app folder)

```cron
*/15 * * * * cd /home/ankur/neev-cms && /usr/bin/flock -n .update-check.lock /usr/bin/env bash -c 'grep -qe --approved update.sh && bash <(tr -d "\r" < update.sh) --approved' >> /home/ankur/neev-cms/update-logs/update-check.log 2>&1
```

Save and exit (`Ctrl+O`, `Enter`, `Ctrl+X` in `nano`).

### Step 3: Verify the cron entry is installed

```bash
crontab -l
```

### Step 4: Test the exact command once by hand

```bash
cd /home/ankur/neev-cms && /usr/bin/flock -n .update-check.lock /usr/bin/env bash -c 'grep -qe --approved update.sh && bash <(tr -d "\r" < update.sh) --approved'
```

Expected output when nothing is approved: `No update has been approved.`
