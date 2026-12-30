// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Team emails sent from Convex through Resend's HTTP API (no SDK): one per new Support Center request (support.ts) and the weekly report (weeklyReport.ts). Plain text only, so a visitor's message is never rendered as HTML. */

const RESEND_URL = "https://api.resend.com/emails"
/** Resend's shared test sender; it delivers only to the Resend account's own address until a domain is verified. */
const DEFAULT_FROM = "Avana <onboarding@resend.dev>"

export type EmailSettings = { apiKey: string; to: string[]; from: string }

export function emailSettings(env: Record<string, string | undefined> = process.env): EmailSettings | null {
  const apiKey = env.RESEND_API_KEY?.trim()
  const to = (env.SUPPORT_NOTIFY_EMAIL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (!apiKey || to.length === 0) return null
  return { apiKey, to, from: env.SUPPORT_EMAIL_FROM?.trim() || DEFAULT_FROM }
}

export type SendResult = { sent: true; id?: string } | { sent: false; reason: string }

/** Sends one plain-text email. Never throws: a missing setting or a failed send comes back as `{ sent: false }`. */
export async function sendTeamEmail(email: { subject: string; text: string; replyTo?: string }): Promise<SendResult> {
  const settings = emailSettings()
  if (!settings) {
    console.warn("[email] skipped: RESEND_API_KEY or SUPPORT_NOTIFY_EMAIL is not set")
    return { sent: false, reason: "not_configured" }
  }
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: settings.from,
        to: settings.to,
        subject: email.subject,
        text: email.text,
        ...(email.replyTo ? { reply_to: email.replyTo } : {}),
      }),
    })
    if (!res.ok) {
      console.warn(`[email] Resend answered ${res.status}`)
      return { sent: false, reason: `http_${res.status}` }
    }
    const body = (await res.json().catch(() => ({}))) as { id?: unknown }
    return { sent: true, id: typeof body.id === "string" ? body.id : undefined }
  } catch (error) {
    console.warn("[email] send failed", error instanceof Error ? error.message : String(error))
    return { sent: false, reason: "network" }
  }
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

/** A thumbs-down on an Ask AI answer, as the team's email: the same inbox as support requests. */
export function answerReportEmail(r: {
  wallet?: string
  threadId: string
  messageId: string
  reasons: string[]
  note?: string
  answer?: string | null
  createdAt: number
}): { subject: string; text: string } {
  const text = [
    `Ask AI answer reported — ${new Date(r.createdAt).toISOString()}`,
    "",
    `Reason: ${r.reasons.join(", ") || "none given"}`,
    `Wallet: ${r.wallet ?? "not signed in"}`,
    `Chat: ${r.threadId}`,
    `Answer: ${r.messageId}`,
    ...(r.note ? ["", r.note] : []),
    "",
    r.answer ? r.answer.slice(0, 4_000) : "(The answer's words could not be read.)",
  ].join("\n")
  return { subject: "Avana support: Ask AI answer reported", text }
}

export function supportRequestEmail(r: {
  wallet?: string
  userEmail?: string
  category: string
  categoryLabel?: string
  topic: string
  topicLabel?: string
  message: string
  userAgent?: string
  createdAt: number
}): { subject: string; text: string; replyTo?: string } {
  const topic = r.topicLabel || r.topic
  const replyTo = r.userEmail && EMAIL_RE.test(r.userEmail) ? r.userEmail : undefined
  const text = [
    `New support request — ${new Date(r.createdAt).toISOString()}`,
    "",
    `Category: ${r.categoryLabel || r.category}`,
    `Topic: ${topic}`,
    `Wallet: ${r.wallet ?? "not signed in"}`,
    ...(r.userEmail ? [`Email: ${r.userEmail}`] : []),
    ...(r.userAgent ? [`Browser: ${r.userAgent}`] : []),
    "",
    r.message,
  ].join("\n")
  return { subject: `Avana support: ${topic}`.slice(0, 150), text, replyTo }
}
