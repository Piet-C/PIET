// Everything the newsletter needs: the subscriber tables, sending through Resend, and the email designs.
// Sending uses Resend's web API directly, so no extra package has to be installed.
//
// Settings (Vercel → Project → Settings → Environment Variables):
//   RESEND_API_KEY   your Resend API key (starts with re_)
//   NEWSLETTER_FROM  the sender, e.g.  Piet World <news@piet.world>  (domain must be verified in Resend)
//   CRON_SECRET      a long random string; protects the monthly send
//   NEWSLETTER_REPLY_TO  optional: your own email address. When a subscriber presses Reply, it goes there.
//   NEWSLETTER_NOTIFY_TO optional: where to send you notices (new subscriber, monthly report).
//                        If not set, notices go to NEWSLETTER_REPLY_TO.
//   SITE_URL         optional, defaults to https://piet.world

import sql from "@/lib/db"

export const SITE_URL = (process.env.SITE_URL || "https://piet.world").replace(/\/$/, "")
const FROM = process.env.NEWSLETTER_FROM || "Piet World <onboarding@resend.dev>"
const REPLY_TO = process.env.NEWSLETTER_REPLY_TO?.trim() || ""
const NOTIFY_TO = process.env.NEWSLETTER_NOTIFY_TO?.trim() || REPLY_TO

// Creates the two newsletter tables the first time they are needed. Safe to run every time.
export async function ensureNewsletterTables() {
  await sql`
    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      token TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      unsubscribed_at TIMESTAMPTZ
    )`
  await sql`
    CREATE TABLE IF NOT EXISTS newsletter_sends (
      month TEXT PRIMARY KEY,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      photo_count INTEGER NOT NULL,
      recipient_count INTEGER NOT NULL
    )`
}

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const email = raw.trim().toLowerCase()
  if (email.length > 254) return null
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : null
}

export function newToken() {
  return crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "")
}

export function unsubscribeUrl(token: string) {
  return `${SITE_URL}/api/unsubscribe?token=${token}`
}

export type OutgoingEmail = { to: string; subject: string; html: string; unsubscribe?: string }

// Sends emails through Resend, 100 per request. Returns how many were accepted.
export async function sendEmails(emails: OutgoingEmail[]): Promise<{ sent: number; error?: string }> {
  const key = process.env.RESEND_API_KEY
  if (!key) return { sent: 0, error: "RESEND_API_KEY is not set" }
  let sent = 0
  for (let i = 0; i < emails.length; i += 100) {
    const chunk = emails.slice(i, i + 100).map((e) => ({
      from: FROM,
      to: e.to,
      subject: e.subject,
      html: e.html,
      ...(REPLY_TO ? { reply_to: REPLY_TO } : {}),
      ...(e.unsubscribe
        ? { headers: { "List-Unsubscribe": `<${e.unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
        : {}),
    }))
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(chunk),
    })
    if (!res.ok) return { sent, error: `Resend said ${res.status}: ${(await res.text()).slice(0, 300)}` }
    sent += chunk.length
  }
  return { sent }
}

// Sends a short notice to you (the site owner). Does nothing if no address is set; never throws.
export async function notifyOwner(subject: string, lines: string[]) {
  if (!NOTIFY_TO) return
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:21px;color:#222;">${lines
    .map((l) => `<p style="margin:0 0 10px 0;">${esc(l)}</p>`)
    .join("")}</div>`
  try {
    await sendEmails([{ to: NOTIFY_TO, subject: `[piet.world] ${subject}`, html }])
  } catch (e) {
    console.error("Owner notice not sent:", e)
  }
}

// ---- Email designs (plain tables and inline styles, so they look right in every mail app) ----

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function frame(inner: string, unsubscribe: string) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#0b0b0b;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0b;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;font-family:Helvetica,Arial,sans-serif;color:#e8e8e8;">
<tr><td style="padding:0 8px 24px 8px;font-size:15px;letter-spacing:6px;color:#ffffff;">PIET WORLD</td></tr>
${inner}
${REPLY_TO ? `<tr><td style="padding:32px 8px 0 8px;font-size:14px;line-height:20px;color:#bdbdbd;">Want to get in touch? Just reply to this email.</td></tr>` : ""}
<tr><td style="padding:32px 8px 0 8px;font-size:12px;line-height:18px;color:#8a8a8a;">
You get this email because you subscribed at <a href="${SITE_URL}" style="color:#8a8a8a;">piet.world</a>.
<a href="${unsubscribe}" style="color:#8a8a8a;">Unsubscribe</a>
</td></tr>
</table></td></tr></table></body></html>`
}

export function welcomeEmail(unsubscribe: string) {
  return frame(
    `<tr><td style="padding:0 8px;font-size:16px;line-height:24px;">
Thanks for subscribing. Once a month, when there are new photos on the site, you'll get a short email with them.
</td></tr>
<tr><td style="padding:24px 8px 0 8px;"><a href="${SITE_URL}" style="display:inline-block;background:#ffffff;color:#000000;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:14px;">Visit piet.world</a></td></tr>`,
    unsubscribe,
  )
}

export type DigestPhoto = { title: string; image_url: string; thumb_url: string | null }

export function digestEmail(photos: DigestPhoto[], monthLabel: string, unsubscribe: string) {
  const shown = photos.slice(0, 12)
  const rows: string[] = []
  for (let i = 0; i < shown.length; i += 2) {
    const cell = (p?: DigestPhoto) =>
      p
        ? `<td width="50%" valign="top" style="padding:8px;">
<a href="${SITE_URL}" style="text-decoration:none;color:#e8e8e8;">
<img src="${esc(p.thumb_url || p.image_url)}" alt="${esc(p.title)}" width="276" style="display:block;width:100%;max-width:276px;height:auto;border-radius:10px;border:0;">
<div style="padding-top:8px;font-size:13px;line-height:18px;color:#bdbdbd;">${esc(p.title)}</div></a></td>`
        : `<td width="50%" style="padding:8px;"></td>`
    rows.push(`<tr>${cell(shown[i])}${cell(shown[i + 1])}</tr>`)
  }
  const more = photos.length > shown.length ? `. Here are ${shown.length} of them, the rest are on the site` : ""
  return frame(
    `<tr><td style="padding:0 8px 16px 8px;font-size:22px;line-height:28px;color:#ffffff;">New photos, ${esc(monthLabel)}</td></tr>
<tr><td style="padding:0 8px 8px 8px;font-size:15px;line-height:22px;color:#bdbdbd;">${photos.length} new ${photos.length === 1 ? "photo" : "photos"} this month${more}.</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join("")}</table></td></tr>
<tr><td style="padding:16px 8px 0 8px;"><a href="${SITE_URL}" style="display:inline-block;background:#ffffff;color:#000000;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:14px;">See them all on piet.world</a></td></tr>`,
    unsubscribe,
  )
}
