# The customer bundle: everything the installer needs from the vendor for one customer (license, Cloudflare tunnel,
# hostname, registry token, release), in one passphrase-protected file. Made on the vendor's PC by
# scripts/make-customer-bundle.ps1, read by Install-NeevCMS.ps1. Windows PowerShell 5.1 and PowerShell 7 both work.
#
# File layout (.neevkit):
#   "NEEVKIT1" (8 bytes) | salt (16) | iv (16) | AES-256-CBC ciphertext of a zip | HMAC-SHA256 (32) of everything before it
# The two keys come from the passphrase with PBKDF2-SHA256, 600 000 rounds (first 32 bytes encrypt, next 32 sign).
# The HMAC is checked before anything is decrypted, so a wrong passphrase and a damaged file are both caught.
#
# The zip holds:
#   bundle.json            { format, slug, hostname, imageTag (may be blank), tunnelId, ghcrUser, ghcrToken, companyName,
#                            companyAddress, updateApproverEmail, updateNotificationEmail }
#   license.jwt            the signed license (scripts/license/issue-license.ts)
#   cloudflared/config.yml
#   cloudflared/<tunnelId>.json   the tunnel's credentials

$script:KitMagic = [Text.Encoding]::ASCII.GetBytes('NEEVKIT1')
$script:KitRounds = 600000

function Get-KitKeys([string]$Passphrase, [byte[]]$Salt) {
  $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes -ArgumentList @(
    [Text.Encoding]::UTF8.GetBytes($Passphrase), $Salt, $script:KitRounds, [Security.Cryptography.HashAlgorithmName]::SHA256)
  try { $bytes = $kdf.GetBytes(64) } finally { $kdf.Dispose() }
  return @{ Enc = $bytes[0..31]; Mac = $bytes[32..63] }
}

function Protect-NeevKit([byte[]]$Plain, [string]$Passphrase) {
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $salt = New-Object byte[] 16; $iv = New-Object byte[] 16
  $rng.GetBytes($salt); $rng.GetBytes($iv); $rng.Dispose()
  $keys = Get-KitKeys $Passphrase $salt
  $aes = [Security.Cryptography.Aes]::Create()
  $aes.KeySize = 256; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'
  $aes.Key = [byte[]]$keys.Enc; $aes.IV = $iv
  try { $cipher = $aes.CreateEncryptor().TransformFinalBlock($Plain, 0, $Plain.Length) } finally { $aes.Dispose() }
  $body = New-Object IO.MemoryStream
  $body.Write($script:KitMagic, 0, 8); $body.Write($salt, 0, 16); $body.Write($iv, 0, 16); $body.Write($cipher, 0, $cipher.Length)
  $hmac = New-Object Security.Cryptography.HMACSHA256 -ArgumentList (, [byte[]]$keys.Mac)
  try { $tag = $hmac.ComputeHash($body.ToArray()) } finally { $hmac.Dispose() }
  $body.Write($tag, 0, 32)
  return $body.ToArray()
}

function Unprotect-NeevKit([byte[]]$Data, [string]$Passphrase) {
  if ($Data.Length -lt 8 + 16 + 16 + 16 + 32 -or [Text.Encoding]::ASCII.GetString($Data, 0, 8) -ne 'NEEVKIT1') {
    throw 'This is not a Neev CMS customer kit (.neevkit) file'
  }
  $salt = $Data[8..23]; $iv = $Data[24..39]
  $keys = Get-KitKeys $Passphrase ([byte[]]$salt)
  $hmac = New-Object Security.Cryptography.HMACSHA256 -ArgumentList (, [byte[]]$keys.Mac)
  try { $tag = $hmac.ComputeHash($Data, 0, $Data.Length - 32) } finally { $hmac.Dispose() }
  $diff = 0
  for ($i = 0; $i -lt 32; $i++) { $diff = $diff -bor ($tag[$i] -bxor $Data[$Data.Length - 32 + $i]) }
  if ($diff -ne 0) { throw 'The kit passphrase is wrong, or the kit file is damaged' }
  $aes = [Security.Cryptography.Aes]::Create()
  $aes.KeySize = 256; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'
  $aes.Key = [byte[]]$keys.Enc; $aes.IV = [byte[]]$iv
  try { return $aes.CreateDecryptor().TransformFinalBlock($Data, 40, $Data.Length - 40 - 32) } finally { $aes.Dispose() }
}

# A zip (in memory) of the files in a folder, with forward-slash names.
function New-ZipBytes([string]$Folder) {
  Add-Type -AssemblyName System.IO.Compression
  $root = (Resolve-Path $Folder).Path.TrimEnd('\') + '\'
  $mem = New-Object IO.MemoryStream
  $zip = New-Object IO.Compression.ZipArchive -ArgumentList @($mem, [IO.Compression.ZipArchiveMode]::Create, $true)
  try {
    Get-ChildItem -Path $Folder -Recurse -File | ForEach-Object {
      $name = $_.FullName.Substring($root.Length).Replace('\', '/')
      $entry = $zip.CreateEntry($name)
      $out = $entry.Open()
      try { $bytes = [IO.File]::ReadAllBytes($_.FullName); $out.Write($bytes, 0, $bytes.Length) } finally { $out.Dispose() }
    }
  } finally { $zip.Dispose() }
  return $mem.ToArray()
}

function Expand-ZipBytes([byte[]]$Bytes, [string]$Folder) {
  Add-Type -AssemblyName System.IO.Compression
  $zip = New-Object IO.Compression.ZipArchive -ArgumentList @((New-Object IO.MemoryStream -ArgumentList (, $Bytes)), [IO.Compression.ZipArchiveMode]::Read)
  try {
    foreach ($entry in $zip.Entries) {
      if (-not $entry.Name) { continue }
      if ($entry.FullName -notmatch '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$' -or $entry.FullName -match '(^|/)\.\.?(/|$)') {
        throw "The kit has an unexpected file name: $($entry.FullName)"
      }
      $target = Join-Path $Folder ($entry.FullName.Replace('/', '\'))
      New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
      $in = $entry.Open(); $out = [IO.File]::Create($target)
      try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
    }
  } finally { $zip.Dispose() }
}

function ConvertFrom-SecureText([Security.SecureString]$Secure) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
