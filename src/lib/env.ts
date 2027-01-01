/**
 * Startup environment variable validation.
 *
 * Import this at the top of src/lib/db.ts or anywhere that runs at startup.
 * Throws a descriptive error early if required env vars are missing,
 * instead of failing mysteriously at runtime.
 */

import { deploymentConfig } from './deployment-config'
import { getSharedSecret } from './internal-auth'

interface EnvVar {
  key: string
  required: boolean
  description: string
  /** If true, warns if the value looks like a placeholder */
  checkPlaceholder?: boolean
}

const ENV_VARS: EnvVar[] = [
  // Database
  { key: 'DATABASE_URL', required: true, description: 'PostgreSQL connection string', checkPlaceholder: true },

  // Auth
  { key: 'NEXTAUTH_SECRET', required: true, description: 'NextAuth JWT signing secret (min 32 chars)', checkPlaceholder: true },
  { key: 'NEXTAUTH_URL', required: true, description: 'Canonical URL of the application' },

  // App
  { key: 'APP_URL', required: true, description: 'Public application URL' },
  { key: 'INTERNAL_APP_URL', required: false, description: 'Where the app reaches itself to fetch documents to attach (default: 127.0.0.1 on PORT)' },

  // Cron
  { key: 'CRON_SECRET', required: false, description: 'Bearer token for cron job endpoint', checkPlaceholder: true },

  // On-prem: updates approved in Settings (deploy/onprem/README.md, "Remote updates")
  { key: 'UPDATE_APPROVER_EMAIL', required: false, description: 'E-mail of the one App Developer who may approve a server update in Settings (blank = off)' },
  { key: 'UPDATE_NOTIFICATION_EMAIL', required: false, description: 'Where the result of a server update is e-mailed (blank = UPDATE_APPROVER_EMAIL)' },

  // Email — one of these sets must be present
  { key: 'GMAIL_USER', required: false, description: 'Gmail sender address' },
  { key: 'GMAIL_APP_PASSWORD', required: false, description: 'Gmail App Password' },

  // WhatsApp through Gupshup
  { key: 'GUPSHUP_API_KEY', required: false, description: 'Gupshup API key' },
  { key: 'GUPSHUP_SOURCE', required: false, description: 'WhatsApp business number messages are sent from (country code, digits only)' },
  { key: 'GUPSHUP_APP_NAME', required: false, description: 'Gupshup app name of that number' },
  { key: 'GUPSHUP_TEMPLATE_DEMANDS_AND_RECEIPTS', required: false, description: 'Gupshup template ID of demands_and_receipts_v2' },
  { key: 'GUPSHUP_TEMPLATE_QUOTATION', required: false, description: 'Gupshup template ID of quotation_share' },
  { key: 'GUPSHUP_TEMPLATE_STERN_REMINDER', required: false, description: 'Gupshup template ID of overdue_final_reminder (blank = the ID built into the app; set only for another Gupshup account)' },
  { key: 'GUPSHUP_TEMPLATE_LEDGER', required: false, description: 'Gupshup template ID of sale_ledger (blank = the ID built into the app; set only for another Gupshup account)' },
  { key: 'GUPSHUP_TEMPLATE_PORTAL_OTP', required: false, description: 'Gupshup Authentication template ID of portal_login_otp (Customer Portal WhatsApp OTP sign-in)' },
  { key: 'GUPSHUP_TEMPLATE_SALE_APPROVAL_NEEDED', required: false, description: 'Gupshup template ID of sale_approval_needed, to administrators (blank = the ID built into the app; set only for another Gupshup account)' },
  { key: 'GUPSHUP_TEMPLATE_SALE_APPROVAL_RESULT', required: false, description: 'Gupshup template ID of sale_approval_result, to the person who entered the sale (blank = the ID built into the app; set only for another Gupshup account)' },
  { key: 'GUPSHUP_WEBHOOK_SECRET', required: false, description: 'Secret in the callback address given to Gupshup (16+ characters): delivery and read times, and messages people send to the number' },
  { key: 'GUPSHUP_AUTO_REPLY_TEXT', required: false, description: 'Auto-reply to a message sent to the WhatsApp number (blank = the default wording, off = no reply)' },

  // KYC OCR
  { key: 'AZAPI_TOKEN', required: false, description: 'AZAPI OCR API Token' },
]

const PLACEHOLDER_PATTERNS = [
  'change_me',
  'your-secret',
  'your_secret',
  'changeme',
  'placeholder',
  'randompassword',
  'johndoe',
  'mydb',
]

export function validateEnv(): void {
  if (process.env.NODE_ENV === 'test') return

  // Skip validation during build phase (runtime env vars are injected at container startup by Cloud Run)
  if (
    process.env.BUILDING === 'true' ||
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.npm_lifecycle_event === 'build'
  ) {
    return
  }

  const errors: string[] = []
  const warnings: string[] = []

  for (const { key, required, description, checkPlaceholder } of ENV_VARS) {
    const value = process.env[key]

    if (!value) {
      if (required) {
        errors.push(`  ✗ ${key} — ${description}`)
      }
      continue
    }

    if (checkPlaceholder) {
      const lower = value.toLowerCase()
      if (PLACEHOLDER_PATTERNS.some((p) => lower.includes(p))) {
        warnings.push(`  ⚠ ${key} looks like a placeholder value. Update before going to production.`)
      }
    }
  }

  // CRON_SECRET guards the scheduler endpoint and lets the app fetch its own documents to attach to emails/WhatsApp
  if (!getSharedSecret()) {
    warnings.push('  ⚠ CRON_SECRET is missing, shorter than 16 characters or still a placeholder: scheduled jobs and emailed document attachments will be refused. Generate one with `openssl rand -hex 32`.')
  }

  // NEXTAUTH_SECRET strength check
  const secret = process.env.NEXTAUTH_SECRET
  if (secret && secret.length < 32) {
    warnings.push('  ⚠ NEXTAUTH_SECRET is less than 32 characters. Use `openssl rand -base64 32` to generate a strong secret.')
  }

  // NEXTAUTH_URL / APP_URL must be real, parseable URLs — NextAuth calls
  // `new URL(NEXTAUTH_URL)` internally, so a leftover "<...>" template
  // placeholder crashes with a bare "Invalid URL" deep in a library, not a
  // message pointing at the actual misconfigured env var. Catch it here instead.
  for (const key of ['NEXTAUTH_URL', 'APP_URL']) {
    const value = process.env[key]
    if (value) {
      try {
        new URL(value)
      } catch {
        errors.push(`  ✗ ${key} — "${value}" is not a valid URL (still a template placeholder like "<customer-slug>.<your-domain>"? it needs a real value, e.g. "http://localhost:8080" for local testing)`)
      }
    }
  }

  // Email: at least one provider must be configured
  const hasGmail = process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD
  const hasSmtp = process.env.SMTP_HOST && process.env.SMTP_USER
  if (!hasGmail && !hasSmtp && process.env.NODE_ENV === 'production') {
    warnings.push('  ⚠ No email provider configured. Set GMAIL_USER + GMAIL_APP_PASSWORD or SMTP_HOST + SMTP_USER.')
  }

  // Storage: required vars depend on which adapter deployment-config.ts selected
  if (deploymentConfig.storageProvider === 's3') {
    if (!process.env.AWS_S3_BUCKET) {
      warnings.push('  ⚠ AWS_S3_BUCKET not set — falling back to default bucket name "friends-conman-docs".')
    }
    if (deploymentConfig.target === 'onprem' && !process.env.S3_ENDPOINT) {
      warnings.push('  ⚠ S3_ENDPOINT not set for an on-prem deployment — the S3 adapter will talk to real AWS S3, not a self-hosted S3 server.')
    }
  } else if (deploymentConfig.storageProvider === 'local') {
    // The container's root filesystem is read-only: without a mounted folder every upload would fail
    if (process.env.NODE_ENV === 'production' && !process.env.LOCAL_STORAGE_DIR?.trim()) {
      errors.push('  ✗ LOCAL_STORAGE_DIR — STORAGE_PROVIDER=local needs the folder that holds the uploaded files (on-prem: "/data/files", the files volume in docker-compose.yml)')
    }
  } else if (!process.env.GCS_BUCKET_NAME) {
    warnings.push('  ⚠ GCS_BUCKET_NAME not set — falling back to default bucket name "friends-conman-docs".')
  }

  // License gate: only relevant when LICENSE_MODE=onprem (deploymentConfig.licenseEnforced)
  if (deploymentConfig.licenseEnforced) {
    const licenseToken = process.env.LICENSE_TOKEN
    if (!licenseToken) {
      errors.push('  ✗ LICENSE_TOKEN — required when LICENSE_MODE=onprem (issue one with scripts/license/issue-license.ts)')
    } else if (PLACEHOLDER_PATTERNS.some((p) => licenseToken.toLowerCase().includes(p))) {
      warnings.push('  ⚠ LICENSE_TOKEN looks like a placeholder value — the app will refuse to serve until a real signed token is set.')
    }
  }

  if (process.env.NODE_ENV === 'production' && !process.env.PII_ENCRYPTION_KEY?.trim()) {
    errors.push('  ✗ PII_ENCRYPTION_KEY — encrypts PAN and Aadhaar numbers at rest (generate with: openssl rand -base64 32, and back it up separately from the database)')
  }

  if (errors.length > 0) {
    console.error('\n[ENV] ❌ Missing required environment variables:\n')
    errors.forEach((e) => console.error(e))
    console.error('\nCopy .env.example to .env.local and fill in the values.\n')
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`Missing required environment variables:\n${errors.join('\n')}`)
    }
  }

  if (warnings.length > 0) {
    console.warn('\n[ENV] ⚠ Environment warnings:')
    warnings.forEach((w) => console.warn(w))
    console.warn()
  }
}

// Run validation immediately when this module is loaded
validateEnv()
