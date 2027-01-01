<#
.SYNOPSIS
    Sets up the Neev CMS demo on Google Cloud Run: Cloud SQL (PostgreSQL), Cloud Storage, Secret Manager and the GitHub link.

.DESCRIPTION
    The demo runs the same image as on-prem. The app is not deployed by this script: .github/workflows/deploy.yml deploys every
    release tag after "Release on-prem image" has passed (see DEPLOYMENT_GCP.md). This script prepares everything around it, and
    it is safe to run again (it only creates what is missing):

    First run (before the first deploy):
      1. Checks gcloud, the project and that billing is on, and turns on the Google Cloud services it needs
      2. The app's service account (Cloud SQL, its bucket and its secrets only; no keys)
      3. A private Cloud Storage bucket for documents
      4. A database and database user of its own on the Cloud SQL instance
      5. The secrets in Secret Manager, named "<service>-<NAME>": DATABASE_URL, NEXTAUTH_SECRET, CRON_SECRET, PII_ENCRYPTION_KEY
         (generated once and never replaced: a new key would make the stored PAN and Aadhaar unreadable), AZAPI_TOKEN (the KYC OCR,
         the same token as on-prem), ADMIN_PASSWORD (the first App Developer's), and the on-prem Gmail and Gupshup settings
         (GMAIL_USER, GMAIL_APP_PASSWORD, GUPSHUP_API_KEY, GUPSHUP_SOURCE, GUPSHUP_APP_NAME and two template IDs)
      6. Workload Identity Federation for GitHub Actions (only this repository) and a deploy-only service account
      Then it prints the GitHub secrets and variables to add.

    Run it again once the workflow has deployed the service:
      7. Opens the site to the public, creates the first App Developer, loads the demo data and schedules the daily job

    E-mail and WhatsApp reach the demo only while the GitHub variable DEMO_MESSAGING is "on". The demo buyers have example.com
    addresses and reserved numbers, and every demo sale has communication off.

.PARAMETER ProjectId     Google Cloud project id (default "neev-cms")
.PARAMETER Region        Region for everything (default "asia-south1", Mumbai)
.PARAMETER ServiceName   Cloud Run service name (default "neev-cms-demo"); also the prefix of its secrets and jobs
.PARAMETER SqlInstance   Cloud SQL instance (default "neev-cms-db"; created if missing)
.PARAMETER AdminEmail    Sign-in e-mail of the first App Developer (default: the gcloud account)
.PARAMETER Repository    GitHub repository allowed to deploy, owner/name (default: this checkout's, from gh)

.EXAMPLE
    .\deploy-cloudrun.ps1
#>

[CmdletBinding()]
param(
    [string]$ProjectId = "neev-cms",
    [string]$Region = "asia-south1",
    [string]$ServiceName = "neev-cms-demo",
    [string]$SqlInstance = "neev-cms-db",
    [string]$SqlTier = "db-g1-small",
    [string]$DbName = "neev_demo",
    [string]$DbUser = "neev_demo",
    [string]$BucketName = "",
    [string]$ArtifactRepository = "cloud-run-source-deploy",
    [string]$AdminEmail = "",
    [string]$AdminName = "Demo Admin",
    [string]$Repository = ""
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Step { param([string]$Message) Write-Host "`n== $Message" -ForegroundColor Cyan }
function Write-Info { param([string]$Message) Write-Host "   $Message" -ForegroundColor Yellow }
function Write-Ok   { param([string]$Message) Write-Host "   OK  $Message" -ForegroundColor Green }

# Runs gcloud and stops the script when it fails. Only the first words of the command are shown in the error, because some
# commands carry a secret in their arguments.
function Invoke-Gcloud {
    # gcloud prints harmless warnings on stderr: they must not stop the script, only its exit code does
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & gcloud @args
    $code = $LASTEXITCODE
    $ErrorActionPreference = $previous
    if ($code -ne 0) { throw "gcloud $(($args | Select-Object -First 3) -join ' ') failed (exit code $code)" }
}

# True when the gcloud command succeeds; used to ask "does this exist already?" without printing errors
function Test-Gcloud {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "SilentlyContinue"
    & gcloud @args *> $null
    $ok = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $previous
    return $ok
}

# The output of a gcloud query, trimmed ("" when it fails)
function Get-Gcloud {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "SilentlyContinue"
    $out = & gcloud @args 2> $null
    $ErrorActionPreference = $previous
    if ($LASTEXITCODE -ne 0) { return "" }
    return ("$out").Trim()
}

function New-RandomText {
    param([int]$Length = 32)
    $chars = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    $bytes = New-Object byte[] $Length
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function New-RandomBytes {
    param([int]$Count = 32, [ValidateSet("base64", "hex")][string]$As = "base64")
    $bytes = New-Object byte[] $Count
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    if ($As -eq "hex") { return ([BitConverter]::ToString($bytes) -replace "-", "").ToLower() }
    return [Convert]::ToBase64String($bytes)
}

function Get-SecretName { param([string]$Name) return "$ServiceName-$Name" }
function Test-Secret { param([string]$Name) return (Test-Gcloud secrets describe (Get-SecretName $Name) --project=$ProjectId) }

# Stores a secret's value without a trailing newline (piping a string to gcloud would add one and corrupt the secret)
function Set-SecretValue {
    param([string]$Name, [string]$Value)
    $secret = Get-SecretName $Name
    $file = [IO.Path]::GetTempFileName()
    try {
        [IO.File]::WriteAllText($file, $Value, (New-Object Text.UTF8Encoding($false)))
        if (Test-Gcloud secrets describe $secret --project=$ProjectId) {
            Invoke-Gcloud secrets versions add $secret --data-file=$file --project=$ProjectId --quiet | Out-Null
        } else {
            Invoke-Gcloud secrets create $secret --data-file=$file --replication-policy=automatic --project=$ProjectId --quiet | Out-Null
        }
    } finally {
        Remove-Item $file -Force -ErrorAction SilentlyContinue
    }
}

function Get-SecretValue {
    param([string]$Name)
    $secret = Get-SecretName $Name # a variable: "--secret=(...)" would reach gcloud as two arguments
    $value = Get-Gcloud secrets versions access latest --secret=$secret --project=$ProjectId
    if (-not $value) { throw "The secret $secret could not be read" }
    return $value
}

# A setting shared with on-prem (AZAPI, Gmail, Gupshup): from the environment, else from this checkout's .env.local / .env, else
# asked for (Enter = none). The value is never printed.
function Find-Setting {
    param([string]$Name)
    $fromEnv = [Environment]::GetEnvironmentVariable($Name)
    if ($fromEnv) { return $fromEnv }
    foreach ($file in @(".env.local", ".env")) {
        if (-not (Test-Path $file)) { continue }
        foreach ($line in Get-Content $file) {
            if ($line -match "^\s*$Name\s*=\s*(.+?)\s*$") {
                $value = $Matches[1].Trim('"').Trim("'")
                if ($value) { Write-Info "$Name taken from $file"; return $value }
            }
        }
    }
    $secure = Read-Host "$Name (Enter to leave it out)" -AsSecureString
    return [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}

# E-mail and WhatsApp, the same accounts as on-prem. deploy.yml gives them to the demo only while the GitHub variable
# DEMO_MESSAGING is "on". The Gupshup callback address stays with on-prem, so the demo sees no delivered/read ticks.
$messagingSettings = @("GMAIL_USER", "GMAIL_APP_PASSWORD", "GUPSHUP_API_KEY", "GUPSHUP_SOURCE", "GUPSHUP_APP_NAME",
    "GUPSHUP_TEMPLATE_DEMANDS_AND_RECEIPTS", "GUPSHUP_TEMPLATE_QUOTATION")

# Creates the first App Developer with a Cloud Run job on the app's own image (the image has Prisma and bcrypt). The script is
# passed base64-encoded in an environment variable, so no quoting can break it; it does nothing when the database has users.
$createAdminJs = @'
const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const prisma = new PrismaClient()
;(async () => {
  if (await prisma.user.count()) { console.log('The database already has users: nothing was changed'); return }
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase()
  const user = await prisma.user.create({
    data: { name: process.env.ADMIN_NAME || 'Admin', email, password: await bcrypt.hash(process.env.ADMIN_PASSWORD || '', 12), role: 'SUPER_ADMIN', passwordChangedAt: new Date() },
  })
  console.log('Created the App Developer ' + user.email)
})().catch((e) => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
'@

try {
    # -- 1. gcloud, project, billing, services ---------------------------------
    Write-Step "Checking Google Cloud access"
    if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
        throw "The Google Cloud SDK (gcloud) is not installed. Get it from https://cloud.google.com/sdk/docs/install"
    }
    $account = Get-Gcloud config get-value account
    if (-not $account -or $account -eq "(unset)") { Invoke-Gcloud auth login; $account = Get-Gcloud config get-value account }
    Write-Info "Signed in as $account"
    if (-not $AdminEmail) { $AdminEmail = $account }
    if (-not $Repository) { $Repository = Get-Command gh -ErrorAction SilentlyContinue | ForEach-Object { (& gh repo view --json nameWithOwner --jq .nameWithOwner 2>$null) } }
    if (-not $Repository) { throw "Give the GitHub repository with -Repository owner/name" }

    if (-not (Test-Gcloud projects describe $ProjectId)) { throw "Project '$ProjectId' was not found, or you have no access to it" }
    $projectNumber = Get-Gcloud projects describe $ProjectId --format="value(projectNumber)"
    if ((Get-Gcloud billing projects describe $ProjectId --format="value(billingEnabled)") -ne "True") {
        throw "Billing is off for '$ProjectId'. Switch it on at https://console.cloud.google.com/billing/linkedaccount?project=$ProjectId"
    }
    Write-Ok "Project $ProjectId ($projectNumber), region $Region, repository $Repository"

    Write-Step "Turning on the Google Cloud services"
    Invoke-Gcloud services enable run.googleapis.com artifactregistry.googleapis.com sqladmin.googleapis.com `
        secretmanager.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com iam.googleapis.com `
        iamcredentials.googleapis.com sts.googleapis.com logging.googleapis.com --project=$ProjectId
    Write-Ok "Services enabled"

    # -- 2. The app's service account ---------------------------------------------
    Write-Step "Service account for the app"
    $runSaId = "$ServiceName-run"
    $runSa = "$runSaId@$ProjectId.iam.gserviceaccount.com"
    if (-not (Test-Gcloud iam service-accounts describe $runSa --project=$ProjectId)) {
        Invoke-Gcloud iam service-accounts create $runSaId --display-name="Neev CMS demo (Cloud Run)" --project=$ProjectId | Out-Null
        Start-Sleep -Seconds 10 # a new service account takes a moment to be usable in policies
    }
    foreach ($role in @("roles/cloudsql.client", "roles/logging.logWriter")) {
        Invoke-Gcloud projects add-iam-policy-binding $ProjectId --member="serviceAccount:$runSa" --role=$role --condition=None --quiet | Out-Null
    }
    Write-Ok "$runSa (Cloud SQL client, logs)"

    # -- 3. Cloud Storage ---------------------------------------------------------
    Write-Step "Cloud Storage bucket for documents"
    if (-not $BucketName) { $BucketName = "$ServiceName-files" }
    if (-not (Test-Gcloud storage buckets describe "gs://$BucketName" --project=$ProjectId)) {
        if (-not (Test-Gcloud storage buckets create "gs://$BucketName" --location=$Region --uniform-bucket-level-access --public-access-prevention --project=$ProjectId)) {
            $BucketName = "$BucketName-$ProjectId" # bucket names are global: the first name may belong to someone else
            if (-not (Test-Gcloud storage buckets describe "gs://$BucketName" --project=$ProjectId)) {
                Invoke-Gcloud storage buckets create "gs://$BucketName" --location=$Region --uniform-bucket-level-access --public-access-prevention --project=$ProjectId
            }
        }
    }
    Invoke-Gcloud storage buckets add-iam-policy-binding "gs://$BucketName" --member="serviceAccount:$runSa" --role=roles/storage.objectAdmin --project=$ProjectId --quiet | Out-Null
    Write-Ok "gs://$BucketName (private)"

    # -- 4. Cloud SQL ---------------------------------------------------------------
    Write-Step "Cloud SQL database"
    $sqlConnection = "${ProjectId}:${Region}:${SqlInstance}"
    if (-not (Test-Gcloud sql instances describe $SqlInstance --project=$ProjectId)) {
        Write-Info "Creating the instance $SqlInstance (about 5-10 minutes)"
        Invoke-Gcloud sql instances create $SqlInstance --database-version=POSTGRES_16 --edition=ENTERPRISE --tier=$SqlTier `
            --region=$Region --storage-type=SSD --storage-size=10GB --storage-auto-increase `
            --backup-start-time=21:00 --deletion-protection --project=$ProjectId
    }
    $state = Get-Gcloud sql instances describe $SqlInstance --project=$ProjectId --format="value(state)"
    if ($state -ne "RUNNABLE") {
        throw "The Cloud SQL instance $SqlInstance is $state. After billing is switched back on it can take a while to resume; if it stays suspended, start it at https://console.cloud.google.com/sql/instances/$SqlInstance/overview?project=$ProjectId and run this again"
    }
    # Cloud SQL runs one operation at a time (after a billing pause it is busy resuming for a while)
    for ($i = 0; $i -lt 90; $i++) {
        $busy = Get-Gcloud sql operations list --instance=$SqlInstance --project=$ProjectId --filter="status!=DONE" --format="value(name)"
        if (-not $busy) { break }
        if ($i -eq 0) { Write-Info "Waiting for a Cloud SQL operation that is still running" }
        Start-Sleep -Seconds 20
    }
    if (-not (Test-Gcloud sql databases describe $DbName --instance=$SqlInstance --project=$ProjectId)) {
        Invoke-Gcloud sql databases create $DbName --instance=$SqlInstance --project=$ProjectId | Out-Null
    }
    if (-not (Test-Secret "DATABASE_URL")) {
        # Letters and digits only, so the password needs no escaping in the URL. Prisma reaches Cloud SQL through the unix socket
        # Cloud Run mounts at /cloudsql; connection_limit keeps several instances under the database's limit.
        $dbPassword = New-RandomText 32
        if (Test-Gcloud sql users describe $DbUser --instance=$SqlInstance --project=$ProjectId) {
            Invoke-Gcloud sql users set-password $DbUser --instance=$SqlInstance --password=$dbPassword --project=$ProjectId | Out-Null
        } else {
            Invoke-Gcloud sql users create $DbUser --instance=$SqlInstance --password=$dbPassword --project=$ProjectId | Out-Null
        }
        Set-SecretValue "DATABASE_URL" "postgresql://${DbUser}:${dbPassword}@localhost/${DbName}?host=/cloudsql/${sqlConnection}&connection_limit=5"
    }
    Write-Ok "$sqlConnection / database $DbName, user $DbUser"

    # -- 5. Secrets -------------------------------------------------------------------
    Write-Step "Secrets in Secret Manager"
    if (-not (Test-Secret "NEXTAUTH_SECRET"))    { Set-SecretValue "NEXTAUTH_SECRET" (New-RandomBytes 32 "base64") }
    if (-not (Test-Secret "CRON_SECRET"))        { Set-SecretValue "CRON_SECRET" (New-RandomBytes 32 "hex") }
    if (-not (Test-Secret "PII_ENCRYPTION_KEY")) { Set-SecretValue "PII_ENCRYPTION_KEY" (New-RandomBytes 32 "base64") } # never replaced
    if (-not (Test-Secret "ADMIN_PASSWORD")) {
        do { $pw = New-RandomText 20 } until ($pw -cmatch '[A-Za-z]' -and $pw -match '[0-9]') # the app's password rule
        Set-SecretValue "ADMIN_PASSWORD" $pw
    }
    if (-not (Test-Secret "AZAPI_TOKEN")) {
        $token = Find-Setting "AZAPI_TOKEN"
        if (-not $token) { throw "The AZAPI token is needed (the KYC OCR). Set `$env:AZAPI_TOKEN or put AZAPI_TOKEN in .env.local, then run again" }
        Set-SecretValue "AZAPI_TOKEN" $token
    }
    $secrets = @("DATABASE_URL", "NEXTAUTH_SECRET", "CRON_SECRET", "PII_ENCRYPTION_KEY", "AZAPI_TOKEN", "ADMIN_PASSWORD")
    foreach ($name in $messagingSettings) {
        if (-not (Test-Secret $name)) {
            $value = Find-Setting $name
            if ($value) { Set-SecretValue $name $value } else { Write-Info "$name left out: keep DEMO_MESSAGING off until it is added" }
        }
        if (Test-Secret $name) { $secrets += $name }
    }
    foreach ($name in $secrets) {
        Invoke-Gcloud secrets add-iam-policy-binding (Get-SecretName $name) --member="serviceAccount:$runSa" --role=roles/secretmanager.secretAccessor --project=$ProjectId --quiet | Out-Null
    }
    Write-Ok "Secrets: $(($secrets | ForEach-Object { Get-SecretName $_ }) -join ', ')"

    # -- 6. GitHub Actions: Workload Identity Federation and the deploy account ---------
    Write-Step "GitHub Actions access (only $Repository, no keys)"
    if (-not (Test-Gcloud artifacts repositories describe $ArtifactRepository --location=$Region --project=$ProjectId)) {
        Invoke-Gcloud artifacts repositories create $ArtifactRepository --repository-format=docker --location=$Region --description="Neev CMS images" --project=$ProjectId
    }
    $pool = "github"
    if (-not (Test-Gcloud iam workload-identity-pools describe $pool --location=global --project=$ProjectId)) {
        Invoke-Gcloud iam workload-identity-pools create $pool --location=global --display-name="GitHub Actions" --project=$ProjectId
    }
    if (-not (Test-Gcloud iam workload-identity-pools providers describe github --workload-identity-pool=$pool --location=global --project=$ProjectId)) {
        Invoke-Gcloud iam workload-identity-pools providers create-oidc github --workload-identity-pool=$pool --location=global `
            --issuer-uri="https://token.actions.githubusercontent.com" `
            --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" `
            --attribute-condition="assertion.repository=='$Repository'" --project=$ProjectId
    }
    $deploySaId = "neev-deployer"
    $deploySa = "$deploySaId@$ProjectId.iam.gserviceaccount.com"
    if (-not (Test-Gcloud iam service-accounts describe $deploySa --project=$ProjectId)) {
        Invoke-Gcloud iam service-accounts create $deploySaId --display-name="GitHub Actions deploy" --project=$ProjectId | Out-Null
        Start-Sleep -Seconds 10
    }
    # Deploy services and run jobs; push images; run them as the app's account. It cannot read the secrets or change who may open the site.
    Invoke-Gcloud projects add-iam-policy-binding $ProjectId --member="serviceAccount:$deploySa" --role=roles/run.developer --condition=None --quiet | Out-Null
    Invoke-Gcloud artifacts repositories add-iam-policy-binding $ArtifactRepository --location=$Region --member="serviceAccount:$deploySa" --role=roles/artifactregistry.writer --project=$ProjectId --quiet | Out-Null
    Invoke-Gcloud iam service-accounts add-iam-policy-binding $runSa --member="serviceAccount:$deploySa" --role=roles/iam.serviceAccountUser --project=$ProjectId --quiet | Out-Null
    Invoke-Gcloud iam service-accounts add-iam-policy-binding $deploySa --role=roles/iam.workloadIdentityUser `
        --member="principalSet://iam.googleapis.com/projects/$projectNumber/locations/global/workloadIdentityPools/$pool/attribute.repository/$Repository" --project=$ProjectId --quiet | Out-Null
    $wifProvider = "projects/$projectNumber/locations/global/workloadIdentityPools/$pool/providers/github"
    Write-Ok "$deploySa may deploy from $Repository"

    $appUrl = "https://$ServiceName-$projectNumber.$Region.run.app" # Cloud Run's address is known before the first deploy

    # -- 7. After the first deploy: public site, first App Developer, demo data, daily job ----
    if (Test-Gcloud run services describe $ServiceName --region=$Region --project=$ProjectId) {
        Write-Step "Opening the site to the public"
        Invoke-Gcloud run services add-iam-policy-binding $ServiceName --region=$Region --member=allUsers --role=roles/run.invoker --project=$ProjectId --quiet | Out-Null
        # The new permission takes a minute or two to reach Cloud Run's front end
        for ($i = 0; $i -lt 24; $i++) {
            try { Invoke-WebRequest -Uri "$appUrl/api/health" -UseBasicParsing -TimeoutSec 60 | Out-Null; break }
            catch { if ($i -eq 0) { Write-Info "Waiting for the site to become reachable" }; Start-Sleep -Seconds 10 }
        }
        Write-Ok $appUrl

        Write-Step "First App Developer ($AdminEmail)"
        $image = Get-Gcloud run services describe $ServiceName --region=$Region --project=$ProjectId --format="value(spec.template.spec.containers[0].image)"
        $script = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($createAdminJs))
        Invoke-Gcloud run jobs deploy "$ServiceName-admin" --image=$image --region=$Region --service-account=$runSa `
            --set-cloudsql-instances=$sqlConnection `
            --set-secrets="DATABASE_URL=$(Get-SecretName 'DATABASE_URL'):latest,ADMIN_PASSWORD=$(Get-SecretName 'ADMIN_PASSWORD'):latest" `
            --set-env-vars="ADMIN_EMAIL=$AdminEmail,ADMIN_NAME=$AdminName,S=$script" `
            --command=node --args="-e,eval(atob(process.env.S))" --max-retries=0 --task-timeout=300 --project=$ProjectId --quiet | Out-Null
        Invoke-Gcloud run jobs execute "$ServiceName-admin" --region=$Region --wait --project=$ProjectId | Out-Null
        Write-Ok "Done (it changes nothing when the database already has users)"

        Write-Step "Demo data"
        $cron = Get-SecretValue "CRON_SECRET"
        try {
            $r = Invoke-RestMethod -Method Post -Uri "$appUrl/api/cron/demo-data" -Headers @{ Authorization = "Bearer $cron" } `
                -ContentType "application/json" -Body "{}" -TimeoutSec 600
            Write-Ok "Loaded: $($r.data.projects) projects, $($r.data.units) units, $($r.data.sales) sales, $($r.data.payments) payments, $($r.data.inquiries) inquiries"
        } catch {
            $detail = "$($_.ErrorDetails.Message)"
            if ($detail -match "no projects") { Write-Info "The demo already has projects: left as it is" }
            else { throw "The demo data could not be loaded: $(if ($detail) { $detail } else { $_.Exception.Message })" }
        }

        Write-Step "Cloud Scheduler (daily job at 09:00 India time)"
        $job = "$ServiceName-daily"
        $action = "create"; $headersFlag = "--headers" # a new job takes --headers; an existing one needs --update-headers
        if (Test-Gcloud scheduler jobs describe $job --location=$Region --project=$ProjectId) { $action = "update"; $headersFlag = "--update-headers" }
        Invoke-Gcloud scheduler jobs $action http $job --location=$Region --schedule="0 9 * * *" --time-zone="Asia/Kolkata" `
            --uri="$appUrl/api/cron/daily" --http-method=POST "${headersFlag}=Authorization=Bearer $cron" --attempt-deadline=300s --project=$ProjectId | Out-Null
        Write-Ok $job

        try {
            $health = Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 60
            Write-Ok "Health: $($health.status), version $($health.version)"
        } catch { Write-Info "The health check did not answer yet; open $appUrl/api/health in a minute" }

        Write-Host "`n== DONE: $appUrl" -ForegroundColor Green
        Write-Host "   Sign in as $AdminEmail. The password is in Secret Manager; read it with:" -ForegroundColor Yellow
        Write-Host "   gcloud secrets versions access latest --secret=$(Get-SecretName 'ADMIN_PASSWORD') --project=$ProjectId" -ForegroundColor White
    } else {
        Write-Host "`n== Infrastructure ready. Next:" -ForegroundColor Green
        Write-Host "   1. In GitHub (Settings > Secrets and variables > Actions) add:" -ForegroundColor Yellow
        Write-Host "      Secrets:   WIF_PROVIDER         = $wifProvider" -ForegroundColor White
        Write-Host "                 SA_EMAIL             = $deploySa" -ForegroundColor White
        Write-Host "      Variables: GCP_PROJECT_ID       = $ProjectId" -ForegroundColor White
        Write-Host "                 GCP_REGION           = $Region" -ForegroundColor White
        Write-Host "                 CLOUD_RUN_SERVICE    = $ServiceName" -ForegroundColor White
        Write-Host "                 CLOUD_SQL_CONNECTION = $sqlConnection" -ForegroundColor White
        Write-Host "                 GCS_BUCKET_NAME      = $BucketName" -ForegroundColor White
        Write-Host "                 RUN_SA_EMAIL         = $runSa" -ForegroundColor White
        Write-Host "                 APP_URL              = $appUrl" -ForegroundColor White
        Write-Host "                 DEMO_MESSAGING       = on (or off: the demo then sends nothing)" -ForegroundColor White
        Write-Host "   2. Release a tag (or run 'Deploy demo to Cloud Run' by hand with an existing tag)." -ForegroundColor Yellow
        Write-Host "   3. Run this script again: it opens the site, creates the first App Developer and loads the demo data." -ForegroundColor Yellow
    }
} catch {
    Write-Host "`n   FAILED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
