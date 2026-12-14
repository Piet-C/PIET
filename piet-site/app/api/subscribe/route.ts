import sql from "@/lib/db"
import { NextResponse } from "next/server"
import { ensureNewsletterTables, newToken, normalizeEmail, notifyOwner, sendEmails, unsubscribeUrl, welcomeEmail } from "@/lib/newsletter"

export const dynamic = "force-dynamic"

// Called by the Subscribe form. Saves the address and sends a short welcome email.
export async function POST(request: Request) {
  let body: { email?: unknown } = {}
  try { body = await request.json() } catch { /* empty body */ }
  const email = normalizeEmail(body.email)
  if (!email) return NextResponse.json({ error: "Please enter a valid email address" }, { status: 400 })

  await ensureNewsletterTables()
  const existing = await sql`SELECT token, status FROM newsletter_subscribers WHERE email = ${email}`
  if (existing.length > 0 && existing[0].status === "active") {
    return NextResponse.json({ ok: true, already: true }) // already subscribed: no second welcome email
  }

  const token = existing.length > 0 ? (existing[0].token as string) : newToken()
  await sql`
    INSERT INTO newsletter_subscribers (email, token, status)
    VALUES (${email}, ${token}, 'active')
    ON CONFLICT (email) DO UPDATE SET status = 'active', unsubscribed_at = NULL`

  // The address is saved even if the welcome email cannot be sent.
  const unsub = unsubscribeUrl(token)
  const result = await sendEmails([{ to: email, subject: "Welcome to Piet World", html: welcomeEmail(unsub), unsubscribe: unsub }])
  if (result.error) console.error("Welcome email not sent:", result.error)

  // Let the site owner know.
  const total = await sql`SELECT count(*)::int AS n FROM newsletter_subscribers WHERE status = 'active'`
  await notifyOwner(`New subscriber: ${email}`, [
    `${email} just subscribed to the monthly update.`,
    `You now have ${total[0].n} ${total[0].n === 1 ? "subscriber" : "subscribers"}.`,
    ...(result.error ? [`Note: their welcome email could not be sent (${result.error}).`] : []),
  ])

  return NextResponse.json({ ok: true })
}
