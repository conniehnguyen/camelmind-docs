import nodemailer from "nodemailer"
import { notificationDestinations } from "./config"

export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export type NotificationPayload = {
  subject: string
  text: string
  slackBlocks: object[]
}

async function sendSlack(blocks: object[]): Promise<boolean> {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL
  if (!webhookUrl) {
    console.error("Slack destination is enabled but SLACK_WEBHOOK_URL is not set")
    return false
  }
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blocks }),
    })
    if (!res.ok) {
      console.error("Slack webhook error:", await res.text())
      return false
    }
    return true
  } catch (err) {
    console.error("Slack webhook request failed:", err)
    return false
  }
}

let cachedTransporter: ReturnType<typeof nodemailer.createTransport> | null = null

function getTransporter() {
  if (cachedTransporter) return cachedTransporter
  const host = process.env.SMTP_HOST
  const port = Number(process.env.SMTP_PORT ?? 587)
  const user = process.env.SMTP_USER
  const pass = process.env.SMTP_PASSWORD
  if (!host || !user || !pass) return null
  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  })
  return cachedTransporter
}

async function sendEmail(subject: string, text: string): Promise<boolean> {
  const to = process.env.FEEDBACK_EMAIL_TO
  const from = process.env.SMTP_FROM ?? process.env.SMTP_USER
  const transporter = getTransporter()
  if (!to || !from || !transporter) {
    console.error(
      "Email destination is enabled but SMTP_HOST/SMTP_USER/SMTP_PASSWORD/FEEDBACK_EMAIL_TO are not fully configured"
    )
    return false
  }
  try {
    await transporter.sendMail({ to, from, subject, text })
    return true
  } catch (err) {
    console.error("Email notification failed:", err)
    return false
  }
}

// Fans a feedback-widget rating or doc comment out to every destination the
// site has configured (see NotificationsConfig). Used by both
// app/api/feedback and app/api/feedback/comment so the two features share one
// routing setup instead of each wiring Slack/email separately.
export async function dispatchNotification(payload: NotificationPayload): Promise<{ delivered: boolean }> {
  const destinations = notificationDestinations()
  const results = await Promise.all(
    destinations.map((destination) =>
      destination === "slack" ? sendSlack(payload.slackBlocks) : sendEmail(payload.subject, payload.text)
    )
  )
  return { delivered: results.some(Boolean) }
}
