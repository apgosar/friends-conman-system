import nodemailer from 'nodemailer'

export interface EmailPayload {
  to: string | string[]
  subject: string
  html: string
  attachments?: Array<{
    filename: string
    content: Buffer
    contentType: string
  }>
}

// Create a reusable transporter object using the default SMTP transport for Gmail
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587', 10),
  secure: process.env.SMTP_SECURE === 'true', // true for 465, false for other ports
  auth: {
    user: process.env.GMAIL_USER || process.env.SMTP_USER,
    pass: process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS,
  },
})

/** True when a sender and its password are set (Gmail or SMTP); read at request time, so it follows the server's settings. */
export function emailConfigured(): boolean {
  return !!((process.env.GMAIL_USER || process.env.SMTP_USER) && (process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS))
}

export async function sendEmail(payload: EmailPayload): Promise<{ messageId: string }> {
  const defaultFrom = process.env.GMAIL_USER || 'noreply@neevcms.in'
  const fromAddress = process.env.SMTP_FROM_ADDRESS || `${process.env.COMPANY_NAME || 'Neev CMS'} <${defaultFrom}>`

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: Array.isArray(payload.to) ? payload.to.join(', ') : payload.to,
      subject: payload.subject,
      html: payload.html,
      attachments: payload.attachments,
    })

    return { messageId: info.messageId }
  } catch (error: any) {
    throw new Error(`Nodemailer error: ${error.message}`)
  }
}
