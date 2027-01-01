<#
.SYNOPSIS
  Installs, reconnects, restores or moves a Neev CMS on-prem server. NeevCMS-Setup.exe runs this; it can also be run
  on its own from an elevated PowerShell.

.DESCRIPTION
  Everything that matters lives under <Drive>\NeevCMS (default D:\NeevCMS), not on C:, so reinstalling Windows does not
  lose it:
    wsl\ext4.vhdx   the Linux disk: Ubuntu, Docker, the app, the database, the documents, .env, the tunnel
    backups\        the scheduled backups (backup.sh), outside that disk
    *.bat           the launchers the scheduled tasks and desktop shortcuts run
    installer\      this script and the files it installs
    install-logs\   a log of every run

  Modes:
    New          a new server: WSL, Ubuntu, Docker, the app from the customer kit (.neevkit), the first App Developer,
                 the backup passphrase, demo data or an empty start (-StartWith), scheduled tasks, shortcuts, a first
                 backup and a recovery sheet
    Reconnect    after Windows was reinstalled and <Drive>\NeevCMS survived: attaches the existing Linux disk again and
                 recreates the scheduled tasks and shortcuts. Nothing is lost
    Restore      a new or rebuilt machine: like New, but the app and its data come from a backup (.neevbak)
    MoveToDrive  an existing server installed on C: (the old way): moves the Linux disk and the launchers to <Drive>

  Every step checks before it acts, so running the same command again carries on where a failed run stopped. When
  Windows needs a restart to turn WSL on, the script asks, restarts, and carries on by itself after the next sign-in.

.EXAMPLE
  .\Install-NeevCMS.ps1 -Mode New -Kit E:\neev-kit-pfr.neevkit
.EXAMPLE
  .\Install-NeevCMS.ps1 -Mode Reconnect
.EXAMPLE
  .\Install-NeevCMS.ps1 -Mode Restore -BackupFile E:\NeevCMS-Backups\neev-backup-SERVER-20261203-1715.neevbak
.EXAMPLE
  .\Install-NeevCMS.ps1 -Mode MoveToDrive -FromDistro Ubuntu-22.04
#>
[CmdletBinding()]
param(
  [ValidateSet('New', 'Reconnect', 'Restore', 'MoveToDrive')][string]$Mode,
  [ValidatePattern('^[A-Za-z]:$')][string]$Drive = 'D:',
  [string]$Kit,
  [string]$BackupFile,
  [string]$Distro = 'NeevCMS',
  [ValidatePattern('^[a-z][a-z0-9-]{1,30}$')][string]$LinuxUser = 'neev',
  [string[]]$BackupTimes = @('13:30', '17:15'),
  [string]$DailyJobTime = '11:00',
  [string]$FromDistro,
  [string]$RootfsFile,
  [string]$RootfsUrl = 'https://cloud-images.ubuntu.com/wsl/jammy/current/ubuntu-jammy-wsl-amd64-ubuntu22.04lts.rootfs.tar.gz',
  [switch]$AllowSystemDrive,
  [ValidatePattern('^$|^v\d+\.\d+\.\d+$')][string]$Release,
  [ValidateSet('', 'Demo', 'Empty')][string]$StartWith,
  [switch]$Resume
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# WSL distros belong to one Windows account, so the scheduled tasks run as the account that runs this installer.
# Sign in as the server's admin account (a local account with a password) before running it.
$TaskUser = "$env:USERDOMAIN\$env:USERNAME"
$OutputEncoding = New-Object Text.UTF8Encoding -ArgumentList $false   # text piped into wsl.exe is UTF-8
$env:WSL_UTF8 = '1'                                                     # and what wsl.exe prints back
. (Join-Path $PSScriptRoot 'NeevBundle.ps1')

$Root = Join-Path $Drive 'NeevCMS'
$StateFile = Join-Path $Root 'install-state.json'
$ResumeTask = 'NeevCMS-Install-Resume'
$TaskNames = @{ KeepAlive = 'Start-WSL-Docker'; Daily = 'Neev CMS daily job'; UpdateCheck = 'Neev CMS update check'; Backup = 'Neev CMS backup' }

# ---- resuming after the restart that turns WSL on ------------------------------------------------------------------
if ($Resume) {
  if (-not (Test-Path $StateFile)) { throw "Nothing to resume: $StateFile is missing" }
  $saved = Get-Content -Raw $StateFile | ConvertFrom-Json
  foreach ($p in $saved.PSObject.Properties) { Set-Variable -Name $p.Name -Value $p.Value }
  $BackupTimes = @($BackupTimes)
  Unregister-ScheduledTask -TaskName $ResumeTask -Confirm:$false -ErrorAction SilentlyContinue
}
if (-not $Mode) { throw 'Say what to do: -Mode New, Reconnect, Restore or MoveToDrive' }

$WslDir = Join-Path $Root 'wsl'
$Work = Join-Path $Root 'installer\work'
$Logs = Join-Path $Root 'install-logs'
$AppDir = "/home/$LinuxUser/neev-cms"
New-Item -ItemType Directory -Force -Path $Root, $Logs, (Join-Path $Root 'backups') | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Start-Transcript -Path (Join-Path $Logs "install-$Mode-$stamp.log") -Append | Out-Null

$script:StepNo = 0
function Write-Step([string]$Text) { $script:StepNo++; Write-Host ''; Write-Host "[$script:StepNo] $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "  [ok] $Text" -ForegroundColor Green }
function Write-Warn([string]$Text) { Write-Host "  [!!] $Text" -ForegroundColor Yellow }

# ---- small helpers ---------------------------------------------------------------------------------------------------
function Find-Asset([string]$Name) {
  foreach ($dir in @($PSScriptRoot, (Join-Path $PSScriptRoot '..'))) {
    $p = Join-Path $dir $Name
    if (Test-Path $p) { return (Resolve-Path $p).Path }
  }
  throw "The installer file $Name is missing next to Install-NeevCMS.ps1"
}

function ConvertTo-LinuxPath([string]$WindowsPath) {
  $full = [IO.Path]::GetFullPath($WindowsPath)
  return '/mnt/' + $full.Substring(0, 1).ToLower() + $full.Substring(2).Replace('\', '/')
}

function Get-Distro {
  $out = & wsl.exe -l -q 2>$null
  if ($LASTEXITCODE -ne 0) { return @() }
  return @($out | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ })
}

# Runs one step of setup-linux.sh inside the distro. Secrets go in through -InputText (standard input), never as arguments.
function Invoke-Setup {
  param([string]$User, [string[]]$Arguments, [string]$InputText, [string]$Name = $Distro)
  $wslArgs = @('-d', $Name, '-u', $User, '--cd', '/', '-e', 'bash', $script:SetupLinux) + $Arguments
  if ($PSBoundParameters.ContainsKey('InputText')) { $InputText | & wsl.exe @wslArgs } else { & wsl.exe @wslArgs }
  if ($LASTEXITCODE -ne 0) { throw "The Linux step '$($Arguments[0])' did not complete (exit code $LASTEXITCODE). See the messages above." }
}

function Read-Secret([string]$Prompt, [int]$MinLength = 1, [switch]$Twice) {
  for ($try = 1; $try -le 3; $try++) {
    $a = ConvertFrom-SecureText (Read-Host -AsSecureString $Prompt)
    if ($a.Length -lt $MinLength) { Write-Warn "That is shorter than $MinLength characters"; continue }
    if ($Twice) {
      $b = ConvertFrom-SecureText (Read-Host -AsSecureString 'Same again')
      if ($a -ne $b) { Write-Warn 'The two entries are not the same'; continue }
    }
    return $a
  }
  throw 'No usable answer was given'
}

function Read-StartWith {
  if ($StartWith) { return $StartWith }
  Write-Host '  Start with DEMO DATA (three sample projects with sales, payments and inquiries, to show or try the app),'
  Write-Host '  or with an EMPTY instance? Nothing is sent to anyone from the demo sales. While there are no projects,'
  Write-Host '  the demo can also be loaded later from Settings.'
  for ($try = 1; $try -le 3; $try++) {
    $a = (Read-Host '  Demo data or empty? [d/E]').Trim()
    if ($a -eq '' -or $a -match '^(e|empty)$') { return 'Empty' }
    if ($a -match '^(d|demo)$') { return 'Demo' }
    Write-Warn 'Type d for demo data, or e (or just Enter) for an empty instance'
  }
  throw 'No usable answer was given'
}

function Save-State {
  [ordered]@{
    Mode = $Mode; Drive = $Drive; Kit = $Kit; BackupFile = $BackupFile; Distro = $Distro; LinuxUser = $LinuxUser
    BackupTimes = $BackupTimes; DailyJobTime = $DailyJobTime; FromDistro = $FromDistro
    RootfsFile = $RootfsFile; RootfsUrl = $RootfsUrl; AllowSystemDrive = [bool]$AllowSystemDrive; Release = $Release
    StartWith = $StartWith
  } | ConvertTo-Json | Set-Content -Path $StateFile -Encoding UTF8
}

function Protect-Folder([string]$Path) {
  New-Item -ItemType Directory -Force -Path $Path | Out-Null
  & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
}

# ---- 1. this machine ------------------------------------------------------------------------------------------------
function Test-Machine {
  Write-Step 'Checking this computer'
  $principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this as Administrator (right-click, Run as administrator)' }
  $build = [Environment]::OSVersion.Version.Build
  if ($build -lt 19041) { throw "This Windows is too old for WSL 2 (build $build; 19041 or newer is needed)" }
  $info = New-Object IO.DriveInfo -ArgumentList $Drive.Substring(0, 1)
  if (-not $info.IsReady -or $info.DriveType -ne 'Fixed') { throw "Drive $Drive is not a fixed, ready disk. Choose another with -Drive (for example -Drive E:)" }
  if ($info.DriveFormat -ne 'NTFS') { throw "Drive $Drive is $($info.DriveFormat); WSL needs NTFS" }
  if ($Drive -ieq $env:SystemDrive -and -not $AllowSystemDrive) {
    throw "$Drive is the Windows drive: a Windows reinstall would wipe the server. Use another drive, or add -AllowSystemDrive if this machine has only one"
  }
  $freeGb = [math]::Floor($info.AvailableFreeSpace / 1GB)
  if ($Mode -in 'New', 'Restore', 'MoveToDrive' -and $freeGb -lt 40) { throw "Only $freeGb GB is free on $Drive; at least 40 GB is needed" }
  try {
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
    $cs = Get-CimInstance Win32_ComputerSystem
    if (-not $cpu.VirtualizationFirmwareEnabled -and -not $cs.HypervisorPresent) { throw 'Virtualization is turned off in the BIOS/UEFI settings. Turn it on (Intel VT-x / AMD-V / SVM) and run this again' }
  } catch [Microsoft.Management.Infrastructure.CimException] { Write-Warn 'Could not read the virtualization setting (WMI); carrying on' }
  Write-Ok "Windows build $build, drive $Drive has $freeGb GB free"
}

# ---- 2. WSL itself (part of Windows, on C:) -------------------------------------------------------------------------
function Install-WslPlatform {
  Write-Step 'Turning on WSL 2'
  $restart = $false
  foreach ($feature in 'Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform') {
    $state = (Get-WindowsOptionalFeature -Online -FeatureName $feature).State
    if ($state -ne 'Enabled') {
      $r = Enable-WindowsOptionalFeature -Online -FeatureName $feature -All -NoRestart
      if ($r.RestartNeeded) { $restart = $true }
      Write-Ok "Turned on $feature"
    }
  }
  & wsl.exe --version *> $null
  if ($LASTEXITCODE -ne 0) {
    & wsl.exe --install --no-distribution
    if ($LASTEXITCODE -ne 0) { & wsl.exe --update --web-download }
    $restart = $true
  } else {
    & wsl.exe --update *> $null
  }
  if ($restart) {
    Save-State
    $me = "$env:USERDOMAIN\$env:USERNAME"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -NoExit -File `"$PSCommandPath`" -Resume -Drive $Drive"
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
    $who = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName $ResumeTask -Action $action -Trigger $trigger -Principal $who -Force | Out-Null
    Write-Warn 'Windows must restart to finish turning WSL on. The installer carries on by itself after you sign in again.'
    $answer = Read-Host 'Restart now? [Y/n]'
    if ($answer -notmatch '^[nN]') { Stop-Transcript | Out-Null; Restart-Computer -Force; exit 0 }
    Write-Warn 'Restart when you are ready; the installer continues after the next sign-in.'
    Stop-Transcript | Out-Null
    exit 0
  }
  & wsl.exe --set-default-version 2 *> $null
  Write-Ok 'WSL 2 is ready'
}

# ---- 3. the Linux disk on <Drive> ------------------------------------------------------------------------------------
function Install-Distro {
  Write-Step "Installing Ubuntu into $WslDir"
  if ((Get-Distro) -contains $Distro) { Write-Ok "$Distro is already installed"; return }
  if (Test-Path (Join-Path $WslDir 'ext4.vhdx')) {
    throw "$WslDir already holds a Linux disk. To use it, run this with -Mode Reconnect. To start again, move that folder away first"
  }
  $tar = $RootfsFile
  if (-not $tar) {
    $downloads = Join-Path $Root 'downloads'
    New-Item -ItemType Directory -Force -Path $downloads | Out-Null
    $name = Split-Path $RootfsUrl -Leaf
    $tar = Join-Path $downloads $name
    $sums = Join-Path $downloads 'SHA256SUMS'
    Invoke-WebRequest -UseBasicParsing -Uri (($RootfsUrl -replace '/[^/]+$', '') + '/SHA256SUMS') -OutFile $sums
    $expected = (Get-Content $sums | Where-Object { $_ -match [regex]::Escape($name) + '$' } | Select-Object -First 1) -replace '\s.*$', ''
    if (-not $expected) { throw "The checksum list has no entry for $name" }
    if (-not (Test-Path $tar) -or (Get-FileHash $tar -Algorithm SHA256).Hash -ne $expected.ToUpper()) {
      Write-Host '  Downloading Ubuntu 22.04 (about 350 MB)...'
      Invoke-WebRequest -UseBasicParsing -Uri $RootfsUrl -OutFile $tar
    }
    if ((Get-FileHash $tar -Algorithm SHA256).Hash -ne $expected.ToUpper()) { Remove-Item $tar; throw 'The Ubuntu download is damaged (checksum). Run this again' }
    Write-Ok 'Ubuntu downloaded and checked'
  }
  New-Item -ItemType Directory -Force -Path $WslDir | Out-Null
  & wsl.exe --import $Distro $WslDir $tar --version 2
  if ($LASTEXITCODE -ne 0) { throw 'WSL could not import Ubuntu' }
  Write-Ok "Ubuntu installed as $Distro"
}

function Initialize-Linux {
  Write-Step 'Setting up Linux and Docker (this takes a few minutes)'
  Invoke-Setup -User root -Arguments @('base', $LinuxUser)
  & wsl.exe --terminate $Distro | Out-Null   # restart, so systemd and the default user take effect
  Invoke-Setup -User root -Arguments @('ready')
}

function Copy-Stack([switch]$ScriptsOnly) {
  $what = if ($ScriptsOnly) { 'scripts' } else { 'all' }
  Invoke-Setup -User $LinuxUser -Arguments @('app', $AppDir, (ConvertTo-LinuxPath $script:Assets), $what)
}

# ---- 4. Windows side: tasks, launchers, shortcuts, power --------------------------------------------------------------
function Install-Launcher {
  Write-Step "Writing the launchers in $Root"
  $backupDir = Join-Path $Root 'backups'
  foreach ($name in 'Update-NeevCMS.bat', 'Run-NeevDailyJob.bat', 'Run-NeevUpdateCheck.bat', 'Run-NeevBackup.bat') {
    $lines = Get-Content (Find-Asset $name)
    $lines = $lines -replace '^set "DISTRO=.*"$', "set `"DISTRO=$Distro`"" `
                    -replace '^set "APPDIR=.*"$', "set `"APPDIR=$AppDir`"" `
                    -replace '^set "WSLUSER=.*"$', 'set "WSLUSER="' `
                    -replace '^set "BACKUPDIR=.*"$', "set `"BACKUPDIR=$backupDir`""
    Set-Content -Path (Join-Path $Root $name) -Value $lines -Encoding ascii
  }
  # The WSL app's own wsl.exe: the one built into Windows 10 (System32) cannot start it from a scheduled task that
  # runs while nobody is signed in ("The file cannot be accessed by the system"). keepalive.log says why it stopped.
  Set-Content -Path (Join-Path $Root 'keepalive.cmd') -Encoding ascii -Value @(
    '@echo off'
    'set WSL_UTF8=1'
    'set "WSL=wsl.exe"'
    'if exist "%ProgramFiles%\WSL\wsl.exe" set "WSL=%ProgramFiles%\WSL\wsl.exe"'
    'echo %date% %time% keep-alive started >> "%~dp0keepalive.log"'
    "`"%WSL%`" -d $Distro -u root -e sleep infinity >> `"%~dp0keepalive.log`" 2>&1"
    'echo %date% %time% keep-alive ended, exit code %ERRORLEVEL% >> "%~dp0keepalive.log"'
  )
  $shell = New-Object -ComObject WScript.Shell
  foreach ($s in @(@{ Name = 'Update Neev CMS'; Target = 'Update-NeevCMS.bat'; Args = '' },
                   @{ Name = 'Back up Neev CMS to external drive'; Target = 'Run-NeevBackup.bat'; Args = '--external' })) {
    $lnk = $shell.CreateShortcut("$env:PUBLIC\Desktop\$($s.Name).lnk")
    $lnk.TargetPath = Join-Path $Root $s.Target
    $lnk.Arguments = $s.Args
    $lnk.WorkingDirectory = $Root
    $lnk.Save()
  }
  Write-Ok 'Launchers and desktop shortcuts are in place'
}

function Get-ProfilePath([string]$Account) {
  $sid = (New-Object Security.Principal.NTAccount -ArgumentList $Account).Translate([Security.Principal.SecurityIdentifier]).Value
  return (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath
}

function Set-WslConfig {
  $profileDir = Get-ProfilePath $TaskUser
  $file = Join-Path $profileDir '.wslconfig'
  $text = if (Test-Path $file) { Get-Content -Raw $file } else { '' }
  if ($text -match '(?m)^\s*vmIdleTimeout\s*=') { return }
  if ($text -match '(?m)^\[wsl2\]') { $text = $text -replace '(?m)^\[wsl2\]\s*$', "[wsl2]`r`nvmIdleTimeout=-1" }
  else { $text = $text.TrimEnd() + "`r`n[wsl2]`r`nvmIdleTimeout=-1`r`n" }
  Set-Content -Path $file -Value $text.TrimStart() -Encoding ascii
  Write-Ok "WSL idle shutdown turned off ($file)"
}

function Set-Power {
  & powercfg.exe /change standby-timeout-ac 0
  & powercfg.exe /change hibernate-timeout-ac 0
  & powercfg.exe /hibernate off
  Write-Ok 'Sleep and hibernation are off (a sleeping server is an offline server)'
}

function Register-NeevTask([string]$Name, [string]$Execute, [object[]]$Triggers, [TimeSpan]$Limit, [switch]$CatchUp, [string]$Argument = '') {
  $action = if ($Argument) { New-ScheduledTaskAction -Execute $Execute -Argument $Argument -WorkingDirectory $Root } else { New-ScheduledTaskAction -Execute $Execute -WorkingDirectory $Root }
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit $Limit -StartWhenAvailable:$CatchUp
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $Triggers -Settings $settings -User $TaskUser -Password $script:TaskPassword -RunLevel Highest -Force | Out-Null
}

function Install-Task {
  Write-Step 'Creating the scheduled tasks'
  $every = { param($minutes) New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes $minutes) }
  Register-NeevTask $TaskNames.KeepAlive (Join-Path $Root 'keepalive.cmd') @((New-ScheduledTaskTrigger -AtStartup), (& $every 5)) ([TimeSpan]::Zero)
  Register-NeevTask $TaskNames.Daily (Join-Path $Root 'Run-NeevDailyJob.bat') @(New-ScheduledTaskTrigger -Daily -At $DailyJobTime) (New-TimeSpan -Hours 2) -CatchUp
  Register-NeevTask $TaskNames.UpdateCheck (Join-Path $Root 'Run-NeevUpdateCheck.bat') @(& $every 15) (New-TimeSpan -Hours 2)
  Register-NeevTask $TaskNames.Backup (Join-Path $Root 'Run-NeevBackup.bat') @($BackupTimes | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }) (New-TimeSpan -Hours 4) -CatchUp
  $limit = (Get-ScheduledTask -TaskName $TaskNames.KeepAlive).Settings.ExecutionTimeLimit
  if ($limit -ne 'PT0S') { throw "The keep-alive task has a time limit ($limit); it must have none" }
  Write-Ok "Keep-alive (every 5 minutes and at startup), daily job $DailyJobTime, update check every 15 minutes, backups $($BackupTimes -join ' and ')"
  Set-WslConfig
  Set-Power
  & wevtutil.exe sl Microsoft-Windows-TaskScheduler/Operational /ms:67108864 2>$null
}

function Start-KeepAlive {
  & wsl.exe --shutdown
  Start-Sleep -Seconds 5   # let WSL finish stopping before the task starts it again
  Start-ScheduledTask -TaskName $TaskNames.KeepAlive
  # check passively first: a command run inside Linux would start it by itself and hide a task that does not work
  Start-Sleep -Seconds 15
  if ((Get-ScheduledTask -TaskName $TaskNames.KeepAlive).State -ne 'Running') {
    $log = Join-Path $Root 'keepalive.log'
    if (Test-Path $log) { Write-Host '  keepalive.log:'; Get-Content $log -Tail 6 | ForEach-Object { Write-Host "    $_" } }
    throw "The keep-alive task '$($TaskNames.KeepAlive)' did not stay running. See keepalive.log above, the task's History tab in Task Scheduler, and the antivirus log"
  }
  Write-Ok 'The keep-alive task is running'
  Invoke-Setup -User root -Arguments @('ready')
  Invoke-Setup -User $LinuxUser -Arguments @('health', $AppDir)
}

function Read-TaskPassword {
  Write-Host ''
  Write-Host "  The scheduled tasks run as $TaskUser, also when nobody is signed in, so Windows needs that account's password."
  for ($try = 1; $try -le 3; $try++) {
    $p = ConvertFrom-SecureText (Read-Host -AsSecureString "  Windows password for $TaskUser")
    try {
      Add-Type -AssemblyName System.DirectoryServices.AccountManagement
      $machine = $TaskUser.Split('\')[0] -ieq $env:COMPUTERNAME
      $ctx = New-Object DirectoryServices.AccountManagement.PrincipalContext -ArgumentList $(if ($machine) { 'Machine' } else { 'Domain' })
      if ($ctx.ValidateCredentials($TaskUser.Split('\')[-1], $p)) { return $p }
    } catch { return $p }   # cannot check here: creating the tasks will tell
    if ($try -lt 3) { Write-Warn 'Windows did not accept that password. Try again' }
  }
  # a Microsoft account can fail this check with the right password: creating the tasks is the real test
  Write-Warn 'Windows did not accept it here; carrying on, and creating the tasks will tell'
  return $p
}

function Get-AppAddress {
  $line = & wsl.exe -d $Distro -u $LinuxUser -e grep -m1 '^APP_URL=' "$AppDir/.env" 2>$null
  if ($line -match '^APP_URL="?([^"]+)"?') { return $Matches[1] }
  return '(see APP_URL in .env)'
}

function Write-RecoverySheet([string]$Hostname) {
  $sheet = Join-Path $Root 'RECOVERY-SHEET.txt'
  @"
NEEV CMS SERVER - RECOVERY SHEET                          printed $(Get-Date -Format 'yyyy-MM-dd')
Print this, fill in the passphrase BY HAND, and keep it away from the server.

Web address          : https://$Hostname
Computer             : $env:COMPUTERNAME
Linux disk           : $WslDir\ext4.vhdx   (WSL distro "$Distro", app folder $AppDir)
Backups              : $Root\backups   (twice a day: $($BackupTimes -join ', '))
External drive       : any drive named NEEVBACKUP gets a copy (shortcut "Back up Neev CMS to external drive")

Backup passphrase    : ____________________________________________
                       (without it no backup can be opened; it cannot be recovered)

If Windows breaks but drive $Drive is fine:
   reinstall Windows, run NeevCMS-Setup.exe, choose "Reconnect". Nothing is lost.
If drive $Drive or the computer is lost:
   on a new computer run NeevCMS-Setup.exe, choose "Restore", pick the newest .neevbak
   from the external drive, type the passphrase above. Switch the old computer off first.
"@ | Set-Content -Path $sheet -Encoding UTF8
  Write-Ok "Recovery sheet: $sheet (print it)"
}

# ---- modes -----------------------------------------------------------------------------------------------------------
function Invoke-New {
  if (-not $Kit -or -not (Test-Path $Kit)) { throw 'Give the customer kit: -Kit <file.neevkit> (made with scripts/make-customer-bundle.ps1)' }
  Test-Machine
  Install-WslPlatform

  Write-Step 'Questions (everything is asked now, so the rest can run on its own)'
  $kitDir = Join-Path $Work 'kit'
  Protect-Folder $Work
  for ($try = 1; ; $try++) {
    $kitPass = Read-Secret '  Passphrase of the customer kit'
    try { Remove-Item -Recurse -Force $kitDir -ErrorAction SilentlyContinue; Expand-ZipBytes (Unprotect-NeevKit ([IO.File]::ReadAllBytes($Kit)) $kitPass) $kitDir; break }
    catch { if ($try -ge 3) { throw }; Write-Warn $_.Exception.Message }
  }
  $bundle = Get-Content -Raw (Join-Path $kitDir 'bundle.json') | ConvertFrom-Json
  # The app version is the release this installer was built from (NeevCMS-Setup.exe passes -Release), so the app
  # matches the docker-compose.yml and scripts it installs. A kit's own release is used only without one.
  $tag = if ($Release -and $Release -notlike 'v0.0.0*') { $Release } else { [string]$bundle.imageTag }
  if ($tag -notmatch '^v\d+\.\d+\.\d+$') { throw 'Which release to install is not known: run NeevCMS-Setup.exe from a GitHub Release, or give -Release v1.2.3' }
  Write-Ok "Kit for https://$($bundle.hostname); installing version $tag"
  $adminName = Read-Host '  First App Developer: full name'
  $adminEmail = Read-Host '  First App Developer: e-mail'
  $adminPass = Read-Secret '  First App Developer: password (10+ characters, a letter and a number)' -MinLength 10 -Twice
  Write-Host '  Choose the BACKUP PASSPHRASE. Write it on the recovery sheet: without it no backup can be opened.'
  $backupPass = Read-Secret '  Backup passphrase (12+ characters)' -MinLength 12 -Twice
  $startWith = Read-StartWith
  $script:TaskPassword = Read-TaskPassword

  try {
    Install-Distro
    Initialize-Linux
    Write-Step 'Installing the app'
    Copy-Stack
    Invoke-Setup -User $LinuxUser -Arguments @('configure', $AppDir, (ConvertTo-LinuxPath $kitDir), $tag)
    Invoke-Setup -User $LinuxUser -Arguments @('login', $AppDir, (ConvertTo-LinuxPath $kitDir))
  } finally {
    Remove-Item -Recurse -Force $kitDir -ErrorAction SilentlyContinue
  }
  Write-Host '  Downloading and starting the app (the first download is large; several minutes)...'
  Invoke-Setup -User $LinuxUser -Arguments @('start', $AppDir)
  Invoke-Setup -User $LinuxUser -Arguments @('admin', $AppDir) -InputText ($adminName, $adminEmail, $adminPass -join "`n")
  Invoke-Setup -User $LinuxUser -Arguments @('passphrase', $AppDir) -InputText ($backupPass, $backupPass -join "`n")
  if ($startWith -eq 'Demo') {
    Write-Step 'Loading the demo data'
    # Not needed for the server to work, so a failure here only warns
    try { Invoke-Setup -User $LinuxUser -Arguments @('demo', $AppDir) }
    catch { Write-Warn 'The demo data was not loaded. Load it from Settings (as the App Developer) while there are no projects' }
  }
  Install-Launcher
  Install-Task
  Write-Step 'Restarting Linux the way the server will run it, and checking'
  Start-KeepAlive
  Write-Step 'Making the first backup'
  Invoke-Setup -User $LinuxUser -Arguments @('backup', $AppDir, (ConvertTo-LinuxPath (Join-Path $Root 'backups')))
  Write-RecoverySheet $bundle.hostname
  Complete-Run "https://$($bundle.hostname)"
}

function Invoke-Restore {
  if (-not $BackupFile -or -not (Test-Path $BackupFile)) { throw 'Give the backup to restore: -BackupFile <file.neevbak>' }
  Test-Machine
  Install-WslPlatform
  Write-Step 'Questions'
  $backupPass = Read-Secret '  Backup passphrase (from the recovery sheet)'
  $script:TaskPassword = Read-TaskPassword

  # a copy on this drive: an external drive plugged in later may not be visible inside Linux
  $local = Join-Path $Root ('backups\' + (Split-Path $BackupFile -Leaf))
  if ([IO.Path]::GetFullPath($BackupFile) -ne [IO.Path]::GetFullPath($local)) {
    Copy-Item $BackupFile $local -Force
    if (Test-Path "$BackupFile.sha256") { Copy-Item "$BackupFile.sha256" "$local.sha256" -Force }
  }
  Install-Distro
  Initialize-Linux
  Write-Step 'Restoring the backup (several minutes: the app is downloaded, then the data is put back)'
  Copy-Stack
  Invoke-Setup -User $LinuxUser -Arguments @('restore', $AppDir, (ConvertTo-LinuxPath $local)) -InputText $backupPass
  Install-Launcher
  Install-Task
  Write-Step 'Restarting Linux the way the server will run it, and checking'
  Start-KeepAlive
  $address = Get-AppAddress
  Write-RecoverySheet ($address -replace '^https://', '')
  Complete-Run $address
}

function Invoke-Reconnect {
  Test-Machine
  $vhdx = Join-Path $WslDir 'ext4.vhdx'
  if (-not (Test-Path $vhdx)) {
    $found = Get-ChildItem -Path $Root -Filter *.vhdx -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) { throw "No Linux disk (.vhdx) was found under $Root. If the drive was wiped, use -Mode Restore with a backup" }
    $vhdx = $found.FullName
  }
  Install-WslPlatform
  Write-Step 'Questions'
  $script:TaskPassword = Read-TaskPassword
  Write-Step "Attaching the Linux disk $vhdx"
  if ((Get-Distro) -contains $Distro) { Write-Ok "$Distro is already attached" }
  else {
    # the disk belongs to the Windows accounts of the old installation: give it to this one
    & takeown.exe /F (Split-Path $vhdx) /R /A /D Y | Out-Null
    & icacls.exe (Split-Path $vhdx) /grant '*S-1-5-32-544:(OI)(CI)F' "${TaskUser}:(OI)(CI)F" /T | Out-Null
    & wsl.exe --import-in-place $Distro $vhdx
    if ($LASTEXITCODE -ne 0) { throw 'WSL could not attach the Linux disk' }
    Write-Ok "Attached as $Distro"
  }
  Invoke-Setup -User root -Arguments @('ready')
  Install-Launcher
  Install-Task
  Write-Step 'Restarting Linux the way the server will run it, and checking'
  Start-KeepAlive
  $address = Get-AppAddress
  Write-RecoverySheet ($address -replace '^https://', '')
  Complete-Run $address
}

function Invoke-MoveToDrive {
  Test-Machine
  $old = 'C:\NeevCMS'
  if (-not $FromDistro) {
    $bat = Join-Path $old 'Update-NeevCMS.bat'
    if (Test-Path $bat) { $FromDistro = ((Select-String -Path $bat -Pattern '^set "DISTRO=(.*)"$').Matches[0].Groups[1].Value) }
  }
  if (-not $FromDistro -or (Get-Distro) -notcontains $FromDistro) { throw "Say which distro to move: -FromDistro <name from 'wsl -l -v'>" }
  $oldApp = ''
  if (Test-Path (Join-Path $old 'Update-NeevCMS.bat')) { $oldApp = ((Select-String -Path (Join-Path $old 'Update-NeevCMS.bat') -Pattern '^set "APPDIR=(.*)"$').Matches[0].Groups[1].Value) }
  if ($oldApp -match '^/home/([a-z][a-z0-9-]*)/') { $script:LinuxUser = $Matches[1]; $script:AppDir = $oldApp }
  Write-Step 'Questions'
  $script:TaskPassword = Read-TaskPassword

  Write-Step "Moving $FromDistro to $WslDir (the app is offline for a few minutes)"
  if (Test-Path (Join-Path $WslDir 'ext4.vhdx')) { throw "$WslDir already holds a Linux disk; move it away first" }
  # the default user must be in the disk itself, because an imported distro starts as root otherwise
  Invoke-Setup -User root -Arguments @('wslconf', $LinuxUser) -Name $FromDistro
  Disable-ScheduledTask -TaskName $TaskNames.KeepAlive -ErrorAction SilentlyContinue | Out-Null
  Stop-ScheduledTask -TaskName $TaskNames.KeepAlive -ErrorAction SilentlyContinue
  & wsl.exe --shutdown
  New-Item -ItemType Directory -Force -Path $WslDir | Out-Null
  & wsl.exe --manage $FromDistro --move $WslDir
  if ($LASTEXITCODE -eq 0) {
    $script:Distro = $FromDistro
    Write-Ok "Moved; the distro keeps its name $FromDistro"
  } else {
    Write-Warn 'This WSL cannot move a distro directly; copying it instead (needs room for a second copy)'
    $export = Join-Path $Root 'move-export.vhdx'
    & wsl.exe --export $FromDistro $export --vhd
    if ($LASTEXITCODE -ne 0) { throw 'WSL could not copy the distro. Nothing was changed; turn the keep-alive task on again' }
    if ((Get-Distro) -contains $Distro) { throw "A distro called $Distro already exists" }
    & wsl.exe --import $Distro $WslDir $export --vhd --version 2
    if ($LASTEXITCODE -ne 0) { throw 'WSL could not import the copy. The old distro is untouched; turn the keep-alive task on again' }
    Remove-Item $export -Force
    Write-Ok "Copied as $Distro. The old one ($FromDistro, on C:) is kept until you have checked; then remove it with: wsl --unregister $FromDistro"
  }
  Invoke-Setup -User root -Arguments @('ready')
  Copy-Stack -ScriptsOnly   # its docker-compose.yml and .env stay exactly as they were
  if (Test-Path $old) {
    $keep = Join-Path $Root 'from-C'
    New-Item -ItemType Directory -Force -Path $keep | Out-Null
    Get-ChildItem $old | Move-Item -Destination $keep -Force
    Write-Ok "The old files from $old are in $keep"
  }
  Install-Launcher
  Install-Task
  Enable-ScheduledTask -TaskName $TaskNames.KeepAlive | Out-Null
  Write-Step 'Starting the app from its new place, and checking'
  Start-KeepAlive
  $address = Get-AppAddress
  Write-RecoverySheet ($address -replace '^https://', '')
  Complete-Run $address
}

function Complete-Run([string]$Where) {
  Remove-Item $StateFile -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
  Write-Host ''
  Write-Host '============================================================' -ForegroundColor Green
  Write-Host " Done ($Mode). The app is running; open $Where in a browser." -ForegroundColor Green
  Write-Host " Everything is in $Root. Print $Root\RECOVERY-SHEET.txt." -ForegroundColor Green
  Write-Host ' Name an external drive NEEVBACKUP to get automatic copies.' -ForegroundColor Green
  Write-Host '============================================================' -ForegroundColor Green
}

# ---- run ---------------------------------------------------------------------------------------------------------------
try {
  $script:Assets = $PSScriptRoot
  if (-not (Test-Path (Join-Path $script:Assets 'docker-compose.yml'))) { $script:Assets = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
  # the Linux helper, with Unix line endings whatever the checkout did to it
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  $helper = Join-Path $Work 'setup-linux.sh'
  [IO.File]::WriteAllText($helper, ([IO.File]::ReadAllText((Find-Asset 'setup-linux.sh')) -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding -ArgumentList $false))
  $script:SetupLinux = ConvertTo-LinuxPath $helper
  switch ($Mode) {
    'New' { Invoke-New }
    'Restore' { Invoke-Restore }
    'Reconnect' { Invoke-Reconnect }
    'MoveToDrive' { Invoke-MoveToDrive }
  }
} catch {
  Write-Host ''
  Write-Host "  [FAILED] $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "  Fix that and run the same command again: finished steps are skipped." -ForegroundColor Red
  Write-Host "  Log: $Logs" -ForegroundColor Red
  exit 1
} finally {
  Stop-Transcript -ErrorAction SilentlyContinue | Out-Null
}
