# Neev CMS demo on Google Cloud Run

The public demo runs on Cloud Run with the **same image as the on-prem servers**: every release tag that passes
"Release on-prem image" is deployed to it by [.github/workflows/deploy.yml](.github/workflows/deploy.yml). Nothing is built or
tested a second time. The KYC OCR is the same as on-prem (AZAPI, same token).

| Part | Where |
|---|---|
| App | Cloud Run service `neev-cms-demo`, `asia-south1` (Mumbai), scales to zero, 2 GiB, 1 CPU |
| Database | Cloud SQL for PostgreSQL 16, instance `neev-cms-db`, database `neev_demo` (unix socket, no public IP use) |
| Documents | Cloud Storage bucket `neev-cms-demo-files` (private; files are served through the app's `/api/files`) |
| Secrets | Secret Manager, named `neev-cms-demo-<NAME>`: `DATABASE_URL`, `NEXTAUTH_SECRET`, `CRON_SECRET`, `PII_ENCRYPTION_KEY`, `AZAPI_TOKEN`, `ADMIN_PASSWORD`, and the messaging settings `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `GUPSHUP_API_KEY`, `GUPSHUP_SOURCE`, `GUPSHUP_APP_NAME`, `GUPSHUP_TEMPLATE_DEMANDS_AND_RECEIPTS`, `GUPSHUP_TEMPLATE_QUOTATION` |
| Daily job | Cloud Scheduler `neev-cms-demo-daily`, 09:00 India time, `POST /api/cron/daily` |
| Images | Artifact Registry `asia-south1-docker.pkg.dev/neev-cms/cloud-run-source-deploy/neev-cms-demo:<tag>`, copied from GHCR |
| GitHub access | Workload Identity Federation (pool `github`, only this repository) and the service account `neev-deployer` (no keys) |

E-mail and WhatsApp use the same Gmail and Gupshup accounts as on-prem, and reach the demo only while the GitHub variable
`DEMO_MESSAGING` is `on` (set it to `off` and deploy again to make the demo silent). The demo buyers have example.com addresses
and reserved numbers, and every demo sale has communication off, so a message goes to a real person only when a user puts a
real number on a sale and switches its communication on. Things to know:

- Gupshup sends delivery/read ticks and customers' replies to one callback address, which stays with on-prem. The demo shows
  messages as sent, never as delivered or read, and replies reach on-prem only.
- To show the Customer Portal sign-in, put your own number on a demo sale: the code arrives on WhatsApp from the business number.
- With messaging on, the service runs with `--no-cpu-throttling` (messages are sent just after a request is answered). It still
  scales to zero, but costs more while an instance is up.

## First-time setup

1. On your PC, signed in to gcloud as an owner of the project, from the repository folder (PowerShell):

   ```powershell
   .\deploy-cloudrun.ps1
   ```

   It turns on the services and creates the app's service account, the bucket, the database and its user, the secrets (the
   AZAPI, Gmail and Gupshup settings are read from `.env.local`, or asked for), and the GitHub access. It ends by printing the values for step 2.
   It is safe to run again.

2. In GitHub, **Settings > Secrets and variables > Actions**, add what the script printed:

   | Kind | Name | Example |
   |---|---|---|
   | Secret | `WIF_PROVIDER` | `projects/<number>/locations/global/workloadIdentityPools/github/providers/github` |
   | Secret | `SA_EMAIL` | `neev-deployer@neev-cms.iam.gserviceaccount.com` |
   | Variable | `GCP_PROJECT_ID` | `neev-cms` |
   | Variable | `GCP_REGION` | `asia-south1` |
   | Variable | `CLOUD_RUN_SERVICE` | `neev-cms-demo` |
   | Variable | `CLOUD_SQL_CONNECTION` | `neev-cms:asia-south1:neev-cms-db` |
   | Variable | `GCS_BUCKET_NAME` | `neev-cms-demo-files` |
   | Variable | `RUN_SA_EMAIL` | `neev-cms-demo-run@neev-cms.iam.gserviceaccount.com` |
   | Variable | `APP_URL` | `https://neev-cms-demo-<number>.asia-south1.run.app` |
   | Variable | `DEMO_MESSAGING` | `on` (or `off`) |

   Nothing else: no JSON key, no GHCR token (the workflow's own token reads the image), no app secrets. With `gh`:
   `gh secret set NAME --body VALUE` and `gh variable set NAME --body VALUE`.

3. Deploy once: push a release tag, or run **Actions > Deploy demo to Cloud Run > Run workflow** with a tag that was
   already released.

4. Run `.\deploy-cloudrun.ps1` again. Now that the service exists it opens the site to the public, creates the first
   App Developer (your gcloud e-mail, or `-AdminEmail`), loads the demo data and schedules the daily job. The App Developer's
   password:

   ```powershell
   gcloud secrets versions access latest --secret=neev-cms-demo-ADMIN_PASSWORD --project=neev-cms
   ```

## Every release

`git tag vX.Y.Z; git push origin vX.Y.Z` releases on-prem as before. When that run passes, "Deploy demo to Cloud Run" copies
the image, runs `prisma migrate deploy` as the Cloud Run job `neev-cms-demo-migrate`, deploys, and checks that
`/api/health` reports the new version. A failed release deploys nothing.

Settings of the service live in `deploy.yml` (`--set-env-vars` replaces them all on each deploy), so change them there, not
in the Cloud Console. A secret is changed by adding a version in Secret Manager; the next deploy picks it up. Never replace
`PII_ENCRYPTION_KEY`: the stored PAN and Aadhaar numbers could no longer be read.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "Google Cloud sign-in" fails | `WIF_PROVIDER` / `SA_EMAIL` missing or mistyped, or the repository was renamed: run the script again with `-Repository owner/name` |
| "Copy the release image" fails on pull | The tag was never released (its release run failed) |
| The health check warns the site is not public | Step 4 has not been run yet |
| The script stops: Cloud SQL is SUSPENDED | Billing was off. Once it is back on the instance resumes; if not, start it in the Cloud Console |
| Demo data: "already has projects" | It is only loaded into an empty demo; delete the projects first to load it again |

## Cost

Cloud Run scales to zero (the first visit after a quiet spell takes a few seconds; with `DEMO_MESSAGING` on, an instance is
billed for as long as it is up, not only while it answers). The Cloud SQL `db-g1-small` instance runs
all the time and is most of the bill. Storage, secrets and the scheduler cost very little.
