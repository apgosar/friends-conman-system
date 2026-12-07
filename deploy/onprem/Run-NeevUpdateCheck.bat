@echo off
setlocal
title Neev CMS - Approved update check

rem ---- Set these once, the same way as in Update-NeevCMS.bat ------------------
rem DISTRO  : the WSL distro name shown by "wsl -l -v"
rem APPDIR  : the folder inside that distro that holds docker-compose.yml and .env
rem WSLUSER : leave empty to use the distro's default user
set "DISTRO=NeevCMS"
set "APPDIR=/home/neev/neev-cms"
set "WSLUSER="
rem --------------------------------------------------------------------------

rem Checks the app every 15 minutes for an approved server update (Settings -> Server Update).
rem If an update is approved, installs it with update.sh --approved (backup, migrations, health check,
rem automatic roll-back, and e-mail report). If nothing is approved, exits immediately without touching anything.
rem Uses flock (.update-check.lock) so a running update can never overlap with the next 15-minute run.

rem The WSL app's own wsl.exe: the one built into Windows 10 (System32) cannot start it from a scheduled task
rem that runs while nobody is signed in ("The file cannot be accessed by the system")
set "WSL_UTF8=1"
set "WSL=wsl.exe"
if exist "%ProgramFiles%\WSL\wsl.exe" set "WSL=%ProgramFiles%\WSL\wsl.exe"
set "WSLARGS=-d %DISTRO% --cd ~"
if defined WSLUSER set "WSLARGS=%WSLARGS% -u %WSLUSER%"
set "LOG=%~dp0update-check.log"
set "OUT=%TEMP%\neev-update-check-%RANDOM%.txt"

rem Keep update-check.log from growing forever: if it exceeds ~512 KB, archive it to update-check.log.old
if exist "%LOG%" (
  for %%A in ("%LOG%") do if %%~zA GTR 524288 (
    move /y "%LOG%" "%LOG%.old" >nul 2>&1
  )
)

"%WSL%" %WSLARGS% -e bash -c "cd %APPDIR% || exit 91; grep -qe --approved update.sh || exit 0; exec 8>.update-check.lock; flock -n 8 || { echo 'Another update check is already running.'; exit 0; }; bash <(tr -d '\r' < update.sh) --approved" > "%OUT%" 2>&1
set "RC=%ERRORLEVEL%"

type "%OUT%"
>>"%LOG%" echo [%date% %time%] approved update check, exit code %RC%
>>"%LOG%" type "%OUT%"
del "%OUT%" 2>nul

exit /b %RC%
