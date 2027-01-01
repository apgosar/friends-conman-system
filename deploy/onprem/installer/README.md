# Neev CMS server installer

`NeevCMS-Setup-<tag>.exe` (attached to each GitHub Release by `.github/workflows/release-onprem.yml`) sets up a Windows on-prem server in one go. It copies these files to `<drive>:\NeevCMS\installer` and runs `Install-NeevCMS.ps1` there, elevated. The script can also be run on its own from an elevated PowerShell.

The full walkthrough is in [../DEPLOYMENT-GUIDE.md](../DEPLOYMENT-GUIDE.md). This page is the reference for the installer itself.

## Where things are

Everything that matters lives under `D:\NeevCMS` (or the drive you choose), **not on C:**, so reinstalling Windows does not lose it:

| Path | What |
|---|---|
| `wsl\ext4.vhdx` | the Linux disk: Ubuntu, Docker, the app, the database, the documents, `.env`, the tunnel |
| `backups\` | the scheduled backups (`*.neevbak`), outside the Linux disk |
| `*.bat`, `keepalive.cmd` | the launchers run by the scheduled tasks and the desktop shortcuts |
| `RECOVERY-SHEET.txt` | print it and write the backup passphrase on it by hand |
| `installer\`, `install-logs\` | these files, and a log of every run |

Only the WSL feature, the scheduled tasks, `.wslconfig` and the desktop shortcuts are on C:. **Reconnect** recreates all of them.

## Modes

| Mode | When | Asks for |
|---|---|---|
| `New` | a new server | the customer kit and its passphrase, the first App Developer, a new backup passphrase, demo data or an empty start, the Windows password |
| `Reconnect` | Windows was reinstalled and `D:\NeevCMS` survived | the Windows password |
| `Restore` | the disk or the computer was lost | the `.neevbak` file and its backup passphrase, the Windows password |
| `MoveToDrive` | a server installed on C: the old way (Ubuntu from the Store, launchers in `C:\NeevCMS`) | the Windows password |

All questions are asked at the start, so the rest runs on its own. Every step checks before it acts, so running the same command again carries on where a failed run stopped. If Windows must restart to turn WSL on, the script restarts and carries on by itself after the next sign-in. It does this with a one-time scheduled task, `NeevCMS-Install-Resume`.

**Run it while signed in as the server's admin account.** That should be a local account with a password. WSL distros belong to one Windows account, so the scheduled tasks run as that same account.

## Parameters

| Parameter | Default | Meaning |
|---|---|---|
| `-Mode` | (required) | `New`, `Reconnect`, `Restore`, `MoveToDrive` |
| `-Drive` | `D:` | where `NeevCMS` goes. `C:` is refused unless `-AllowSystemDrive` (a Windows reinstall would wipe it) |
| `-Kit` | | the customer kit (`New`) |
| `-BackupFile` | | the backup to restore (`Restore`). It is copied to `D:\NeevCMS\backups` first |
| `-Distro` | `NeevCMS` | the WSL distro name |
| `-LinuxUser` | `neev` | the Linux user; the app folder is `/home/<user>/neev-cms` |
| `-BackupTimes` | `13:30`, `17:15` | when the backups run (the PC is on 10:00 to 18:00); a missed run happens after the next start |
| `-DailyJobTime` | `11:00` | the daily job (interest, overdue demands, reminders) |
| `-FromDistro` | read from `C:\NeevCMS\Update-NeevCMS.bat` | the distro to move (`MoveToDrive`) |
| `-Release` | passed by `NeevCMS-Setup-<tag>.exe` | the app version to install (`New`). Without it, the kit's release |
| `-StartWith` | asked | `Demo`: three sample projects with sales, payments and inquiries (communication off, example.com buyers); `Empty`: no projects (`New`). Settings can load the demo later while there are no projects |
| `-RootfsFile` / `-RootfsUrl` | Ubuntu 22.04 WSL image from cloud-images.ubuntu.com | an offline copy, or another source. The download is checked against that folder's `SHA256SUMS` |

Ubuntu is installed with `wsl --import` of the official root filesystem image. That avoids the interactive "create a user" step and puts the disk exactly where we want it.

## Scheduled tasks it creates

| Task | Runs | Settings |
|---|---|---|
| `Start-WSL-Docker` | `keepalive.cmd` (`wsl -d NeevCMS -u root -e sleep infinity`, using `C:\Program Files\WSL\wsl.exe`; why it stopped is in `keepalive.log`) at startup and every 5 minutes | no time limit, battery OK, a running copy is not started again |
| `Neev CMS daily job` | `Run-NeevDailyJob.bat` at 11:00 | a missed run happens after the next start |
| `Neev CMS update check` | `Run-NeevUpdateCheck.bat` every 15 minutes | |
| `Neev CMS backup` | `Run-NeevBackup.bat` at 13:30 and 17:15 | a missed run happens after the next start; skipped if a backup from the last 3 hours exists |

These are the settings DEPLOYMENT-GUIDE.md Part C4 used to set by hand in Task Scheduler. It also turns sleep and hibernation off, writes `vmIdleTimeout=-1` to `.wslconfig`, and enlarges the Task Scheduler log.

## The customer kit (`.neevkit`)

Made on the vendor's PC, after Part B of the guide (tunnel, DNS, license, release):

```powershell
.\scripts\make-customer-bundle.ps1 -Slug pfr -Hostname pfr.example.com -TunnelCredentials "$env:USERPROFILE\.cloudflared\<TUNNEL_ID>.json" -License C:\NeevDeploy\pfr\license.jwt -GhcrUser <github-user> -CompanyName "Paradigm Friends Realtors LLP" -UpdateApproverEmail admin@example.com -UpdateNotificationEmail it@example.com
```

It asks for the customer's registry token (`read:packages`) and a kit passphrase. Give the passphrase to the installer separately from the file.

- **The release:** the kit holds none. `NeevCMS-Setup-<tag>.exe` installs `<tag>`, the release it was built from, so the app always matches the `docker-compose.yml` and scripts the installer puts in place. `-Release` on either script is only for a local build of the installer.
- **Remote updates:** `-UpdateApproverEmail` and `-UpdateNotificationEmail` become `UPDATE_APPROVER_EMAIL` and `UPDATE_NOTIFICATION_EMAIL` in `.env` (README.md, "Remote updates"). Give the approver's e-mail as the first App Developer, or create that App Developer later. Leave them out to keep remote updates off.

The kit is a zip with these files:
- `bundle.json`: hostname, tunnel id, registry user and token, company name and address, the update e-mails
- `license.jwt`
- `cloudflared/config.yml`
- `cloudflared/<id>.json`

The zip is encrypted with AES-256-CBC and HMAC-SHA256, with keys from PBKDF2-SHA256 at 600 000 rounds. The format is described in `NeevBundle.ps1`. A wrong passphrase and a damaged file are both refused before anything is decrypted.

## Files

- `Install-NeevCMS.ps1`: the Windows side (checks, WSL, tasks, launchers, shortcuts)
- `setup-linux.sh`: the Linux side, one sub-command per step. Secrets arrive on standard input, never as arguments
- `NeevBundle.ps1`: kit encryption, shared with `scripts/make-customer-bundle.ps1`
- `NeevCMS-Setup.iss`: the Inno Setup wizard that builds the `.exe`

The `.exe` is not code-signed yet, so Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.
