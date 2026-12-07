@echo off
setlocal
title Neev CMS - Backup

rem ---- Set these once, the same way as in Update-NeevCMS.bat ------------------
rem DISTRO    : the WSL distro name shown by "wsl -l -v"
rem APPDIR    : the folder inside that distro that holds docker-compose.yml and .env (absolute, e.g. /home/neev/neev-cms)
rem WSLUSER   : leave empty to use the distro's default user
rem BACKUPDIR : the Windows folder the backups are written to. Keep it on D: (not C:), with no spaces in it
rem LABEL     : an external drive with this name (File Explorer, right-click the drive, Rename) gets a copy
rem SKIPHOURS : a scheduled run does nothing if there is already a backup this many hours old or newer
set "DISTRO=NeevCMS"
set "APPDIR=/home/neev/neev-cms"
set "WSLUSER="
set "BACKUPDIR=D:\NeevCMS\backups"
set "LABEL=NEEVBACKUP"
set "SKIPHOURS=3"
rem --------------------------------------------------------------------------

rem Makes a backup with backup.sh (database, documents and settings, in one encrypted file, see "Backups" in
rem DEPLOYMENT-GUIDE.md), then copies the backups to every plugged-in drive named %LABEL%, into its NeevCMS-Backups folder.
rem   Run-NeevBackup.bat              scheduled run (twice a day): skipped when a recent backup exists
rem   Run-NeevBackup.bat --now        a backup now, whatever the time of the last one
rem   Run-NeevBackup.bat --external   the "Back up to external drive" shortcut: a backup now, waits for the drive,
rem                                   copies, then says when the drive can be removed
rem Every run is added to backup.log next to this file.
rem The scripts below have no > < | & outside quotes (cmd would treat those as redirects or pipes) and no \" inside them.

set "MODE=%~1"
rem WSL's own messages (e.g. "no distribution with the supplied name") in plain text in backup.log, not UTF-16
set "WSL_UTF8=1"
rem The WSL app's own wsl.exe: the one built into Windows 10 (System32) cannot start it from a scheduled task
rem that runs while nobody is signed in ("The file cannot be accessed by the system")
set "WSL=wsl.exe"
if exist "%ProgramFiles%\WSL\wsl.exe" set "WSL=%ProgramFiles%\WSL\wsl.exe"
set "WSLARGS=-d %DISTRO% --cd ~"
if defined WSLUSER set "WSLARGS=%WSLARGS% -u %WSLUSER%"
set "LOG=%~dp0backup.log"
set "OUT=%TEMP%\neev-backup-%RANDOM%.txt"
set "SKIP=--skip-recent %SKIPHOURS%"
if /i "%MODE%"=="--now" set "SKIP="
if /i "%MODE%"=="--external" set "SKIP="

echo.
echo   Neev CMS backup
echo   ---------------
echo.

rem Right after the computer starts, WSL and the app can take a few minutes to come up, so a failed run is tried again
rem (not when the folder or the passphrase is the problem: codes 2 to 5 and 91, 92).
set "TRIES=3"
set "WAIT=240"
set /a TRY=0

:attempt
set /a TRY+=1
"%WSL%" %WSLARGS% -e bash -c "cd %APPDIR% || exit 91; [ -f backup.sh ] || exit 92; IFS=; dest=$(wslpath -u $1); bash <(tr -d '\r' < backup.sh) --to $dest $2 $3" _ "%BACKUPDIR%" %SKIP% > "%OUT%" 2>&1
set "RC=%ERRORLEVEL%"
type "%OUT%"
>>"%LOG%" echo [%date% %time%] backup, attempt %TRY% of %TRIES%, exit code %RC%
>>"%LOG%" type "%OUT%"
del "%OUT%" 2>nul
if "%RC%"=="0" goto copy
if "%RC%"=="2" goto done
if "%RC%"=="3" goto done
if "%RC%"=="4" goto done
if "%RC%"=="5" goto done
if "%RC%"=="8" goto done
if "%RC%"=="91" goto done
if "%RC%"=="92" goto done
if %TRY% GEQ %TRIES% goto done
echo   Not done yet. Trying again in %WAIT% seconds, attempt %TRY% of %TRIES%...
powershell -NoProfile -Command "Start-Sleep -Seconds %WAIT%"
goto attempt

:copy
set "FOUND="
set /a WAITED=0
:finddrive
for /f "usebackq delims=" %%L in (`powershell -NoProfile -Command "[IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.VolumeLabel -eq '%LABEL%' } | ForEach-Object { $_.Name.Substring(0,1) }"`) do call :copyto %%L
if defined FOUND goto done
if /i not "%MODE%"=="--external" goto done
set /a WAITED+=1
if %WAITED% GTR 3 (
  echo   No drive named %LABEL% was found, so nothing was copied to an external drive.
  >>"%LOG%" echo [%date% %time%] no drive named %LABEL% was plugged in
  set "RC=4"
  goto done
)
echo.
echo   Plug in the backup drive ^(named %LABEL%^), wait until Windows shows it, then press a key.
pause >nul
goto finddrive

:copyto
set "FOUND=1"
echo.
echo   Copying the backups to drive %1: ...
rem A drive plugged in after WSL started is not visible inside it yet, so it is mounted first (exit code 10: mounted now).
"%WSL%" -d %DISTRO% -u root -e sh -c "l=$(echo $1 | tr A-Z a-z); mkdir -p /mnt/$l; mountpoint -q /mnt/$l && exit 0; mount -t drvfs $1: /mnt/$l -o uid=$(stat -c %%u $2),gid=$(stat -c %%g $2) && exit 10" _ %1 %APPDIR% > "%OUT%" 2>&1
set "MOUNTED=%ERRORLEVEL%"
"%WSL%" %WSLARGS% -e bash -c "cd %APPDIR% || exit 91; IFS=; dest=$(wslpath -u $1); l=$(echo $2 | tr A-Z a-z); bash <(tr -d '\r' < backup.sh) --to $dest --copy-to /mnt/$l/NeevCMS-Backups" _ "%BACKUPDIR%" %1 >> "%OUT%" 2>&1
set "CRC=%ERRORLEVEL%"
type "%OUT%"
>>"%LOG%" echo [%date% %time%] copy to drive %1, exit code %CRC%
>>"%LOG%" type "%OUT%"
del "%OUT%" 2>nul
if "%MOUNTED%"=="10" "%WSL%" -d %DISTRO% -u root -e sh -c "l=$(echo $1 | tr A-Z a-z); umount /mnt/$l" _ %1 >nul 2>&1
if not "%CRC%"=="0" (
  echo   The copy to drive %1: did NOT complete. See backup.log.
  if "%RC%"=="0" set "RC=%CRC%"
  goto :eof
)
if /i "%MODE%"=="--external" echo   Drive %1: has the backups. Eject it ^(click the USB icon by the clock^), then unplug it and keep it away from this computer.
goto :eof

:done
echo.
if "%RC%"=="0" (echo   Backup done.) else (echo   The backup did NOT complete ^(code %RC%^). See backup.log next to this file.)
if "%RC%"=="3" echo   Set the backup passphrase once, in the Ubuntu window: cd %APPDIR% then bash backup.sh --set-passphrase
if "%RC%"=="91" echo   Could not open the folder %APPDIR% inside %DISTRO%. Fix APPDIR at the top of this file.
if "%RC%"=="92" echo   backup.sh is not in %APPDIR%. Run the updater once ^(it downloads it^), or see DEPLOYMENT-GUIDE.md, Backups.
if /i "%MODE%"=="--external" pause
if /i "%MODE%"=="--now" pause
exit /b %RC%
