<#
.SYNOPSIS
  Makes the customer kit (.neevkit) that NeevCMS-Setup.exe asks for on a new server: the license, the Cloudflare
  tunnel, the hostname, the release and the registry token for one customer, in one passphrase-protected file.

.DESCRIPTION
  Run on YOUR PC, after DEPLOYMENT-GUIDE.md Part B (tunnel created, DNS routed, license issued, release green).
  Carry the .neevkit to the server (USB drive, remote desktop) and give the passphrase separately (say it, do not
  write it next to the file). The format is described in deploy/onprem/installer/NeevBundle.ps1.

  The kit does not fix the app version: NeevCMS-Setup-<tag>.exe installs the release it was built from, so one kit
  works with any later installer. -Release is only for running Install-NeevCMS.ps1 from a local copy.

.EXAMPLE
  .\scripts\make-customer-bundle.ps1 -Slug pfr -Hostname pfr.example.com `
    -TunnelCredentials "$env:USERPROFILE\.cloudflared\8f3c2a1e-5b7d-4c9e-a2f1-0d6b3e9c7a54.json" `
    -License C:\NeevDeploy\pfr\license.jwt -GhcrUser apgosar -CompanyName "Paradigm Friends Realtors LLP" `
    -UpdateApproverEmail admin@example.com -UpdateNotificationEmail it@example.com
  Asks for the registry token (read:packages) and the kit passphrase, then writes C:\NeevDeploy\pfr\neev-kit-pfr.neevkit.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]{2,30}$')][string]$Slug,
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9.-]+\.[a-z]{2,}$')][string]$Hostname,
  [Parameter(Mandatory)][string]$TunnelCredentials,
  [Parameter(Mandatory)][string]$License,
  [Parameter(Mandatory)][string]$GhcrUser,
  [string]$CompanyName = '',
  [string]$CompanyAddress = '',
  # Remote updates (deploy/onprem/README.md, "Remote updates"): the App Developer sign-in e-mail that may approve an
  # update in Settings, and the mailbox the result goes to. Blank leaves remote updates off.
  [ValidatePattern('^$|^[^@\s]+@[^@\s]+\.[^@\s]+$')][string]$UpdateApproverEmail = '',
  [ValidatePattern('^$|^[^@\s]+@[^@\s]+\.[^@\s]+(\s*,\s*[^@\s]+@[^@\s]+\.[^@\s]+)*$')][string]$UpdateNotificationEmail = '',
  [ValidatePattern('^$|^v\d+\.\d+\.\d+$')][string]$Release = '',
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\deploy\onprem\installer\NeevBundle.ps1')

if (-not (Test-Path $TunnelCredentials)) { throw "Tunnel credentials not found: $TunnelCredentials" }
if (-not (Test-Path $License)) { throw "License file not found: $License" }
$cred = Get-Content -Raw $TunnelCredentials | ConvertFrom-Json
$tunnelId = [string]$cred.TunnelID
if ($tunnelId -notmatch '^[0-9a-f-]{36}$') { throw 'That file has no TunnelID: is it the <TUNNEL_ID>.json that "cloudflared tunnel create" wrote?' }
$licenseToken = (Get-Content -Raw $License).Trim()
if ($licenseToken -notmatch '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') { throw "$License does not look like a license token" }

$token = ConvertFrom-SecureText (Read-Host -AsSecureString "GitHub token for this customer (read:packages only)")
if ($token.Length -lt 20) { throw 'That token is too short' }
$pass1 = ConvertFrom-SecureText (Read-Host -AsSecureString 'Kit passphrase (12+ characters; tell it to whoever installs the server)')
$pass2 = ConvertFrom-SecureText (Read-Host -AsSecureString 'Same passphrase again')
if ($pass1.Length -lt 12) { throw 'The passphrase must be at least 12 characters' }
if ($pass1 -ne $pass2) { throw 'The two passphrases are not the same' }

$work = Join-Path ([IO.Path]::GetTempPath()) ("neev-kit-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path (Join-Path $work 'cloudflared') -Force | Out-Null
try {
  [ordered]@{
    format = 1; slug = $Slug; hostname = $Hostname; imageTag = $Release; tunnelId = $tunnelId
    ghcrUser = $GhcrUser; ghcrToken = $token; companyName = $CompanyName; companyAddress = $CompanyAddress
    updateApproverEmail = $UpdateApproverEmail; updateNotificationEmail = $UpdateNotificationEmail
    made = (Get-Date).ToString('s')
  } | ConvertTo-Json | Set-Content -Path (Join-Path $work 'bundle.json') -Encoding UTF8
  Set-Content -Path (Join-Path $work 'license.jwt') -Value $licenseToken -Encoding ascii -NoNewline
  Copy-Item $TunnelCredentials (Join-Path $work "cloudflared\$tunnelId.json")
  @"
tunnel: $tunnelId
credentials-file: /etc/cloudflared/$tunnelId.json

ingress:
  - hostname: $Hostname
    service: http://web:8080
  - service: http_status:404
"@.Replace("`r`n", "`n") | Set-Content -Path (Join-Path $work 'cloudflared\config.yml') -Encoding ascii -NoNewline

  $kit = Protect-NeevKit (New-ZipBytes $work) $pass1
  if (-not $Out) { $Out = Join-Path (Split-Path (Resolve-Path $License)) "neev-kit-$Slug.neevkit" }
  [IO.File]::WriteAllBytes($Out, $kit)
  # read it back, so a kit that cannot be opened is never carried to a customer
  $check = Join-Path $work 'check'
  Expand-ZipBytes (Unprotect-NeevKit ([IO.File]::ReadAllBytes($Out)) $pass1) $check
  if (-not (Test-Path (Join-Path $check 'bundle.json'))) { throw 'The kit did not read back. Nothing was made.' }
  Write-Host "Kit written: $Out"
  $version = if ($Release) { "release $Release" } else { 'the release of the installer it is used with' }
  $updates = if ($UpdateApproverEmail) { "remote updates approved by $UpdateApproverEmail" } else { 'remote updates off' }
  Write-Host "  Customer $Slug, https://$Hostname, $version, tunnel $tunnelId, $updates"
  Write-Host "  It holds the registry token and the tunnel secret: give the passphrase separately from the file."
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
