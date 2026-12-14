import sql from "@/lib/db"
import { NextResponse } from "next/server"
import { digestEmail, ensureNewsletterTables, normalizeEmail, notifyOwner, sendEmails, unsubscribeUrl, type DigestPhoto } from "@/lib/newsletter"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// The monthly email. Vercel calls this every evening from the 28th to the 31st (see vercel.json),
// and it only sends on the last day of the month. It sends the photos added since the last
// newsletter, and does nothing if there are none.
//
// You can also open it yourself in the browser, using your CRON_SECRET as the key:
//   /api/send-digest?key=SECRET&preview=1          shows the email without sending anything
//   /api/send-digest?key=SECRET&to=you@example.com  sends a test copy to that one address only

export async function GET(request: Request) {
  const url = new URL(request.url)
  const secret = process.env.CRON_SECRET
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") || url.searchParams.get("key")
  if (!secret || given !== secret) return new Response("Unauthorized", { status: 401 })

  await ensureNewsletterTables()

  // Photos added since the last newsletter (or in the last 31 days before the very first one).
  const last = await sql`SELECT sent_at FROM newsletter_sends ORDER BY sent_at DESC LIMIT 1`
  const since = last.length > 0 ? new Date(last[0].sent_at as string) : new Date(Date.now() - 31 * 24 * 3600 * 1000)
  const photos = (await sql`
    SELECT title, image_url, thumb_url FROM photos
    WHERE created_at > ${since.toISOString()}
    ORDER BY created_at DESC`) as DigestPhoto[]

  const now = new Date()
  const monthLabel = now.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
  const monthKey = now.toISOString().slice(0, 7) // e.g. 2027-01

  if (url.searchParams.get("preview")) {
    if (photos.length === 0) return new Response("No new photos since the last newsletter, so nothing would be sent.")
    return new Response(digestEmail(photos, monthLabel, unsubscribeUrl("test")), { headers: { "Content-Type": "text/html; charset=utf-8" } })
  }

  const testTo = url.searchParams.get("to")
  if (testTo) {
    if (photos.length === 0) return NextResponse.json({ ok: false, reason: "No new photos since the last newsletter" })
    // If the test address is a subscriber, its unsubscribe link works for real, exactly as in the monthly email.
    // Otherwise it opens a page explaining that this was a test.
    const email = normalizeEmail(testTo)
    const sub = email ? await sql`SELECT token FROM newsletter_subscribers WHERE email = ${email} AND status = 'active'` : []
    const unsub = unsubscribeUrl(sub.length > 0 ? (sub[0].token as string) : "test")
    const result = await sendEmails([{ to: testTo, subject: `[Test] New photos, ${monthLabel}`, html: digestEmail(photos, monthLabel, unsub), unsubscribe: unsub }])
    return NextResponse.json({ ok: !result.error, test: true, photos: photos.length, ...result })
  }

  // The real monthly send happens only on the last day of the month.
  const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000)
  if (tomorrow.getUTCMonth() === now.getUTCMonth()) return NextResponse.json({ ok: true, skipped: "not the last day of the month" })

  // Each month is sent at most once, even if Vercel calls twice.
  const already = await sql`SELECT 1 FROM newsletter_sends WHERE month = ${monthKey}`
  if (already.length > 0) return NextResponse.json({ ok: true, skipped: "already sent this month" })
  if (photos.length === 0) return NextResponse.json({ ok: true, skipped: "no new photos" })

  const subscribers = await sql`SELECT email, token FROM newsletter_subscribers WHERE status = 'active' ORDER BY id`
  if (subscribers.length === 0) return NextResponse.json({ ok: true, skipped: "no subscribers yet" })

  // Claim this month first, so a second call at the same time cannot send it again.
  const claimed = await sql`
    INSERT INTO newsletter_sends (month, photo_count, recipient_count)
    VALUES (${monthKey}, ${photos.length}, ${subscribers.length})
    ON CONFLICT (month) DO NOTHING RETURNING month`
  if (claimed.length === 0) return NextResponse.json({ ok: true, skipped: "already sent this month" })

  const emails = subscribers.map((s) => {
    const unsub = unsubscribeUrl(s.token as string)
    return { to: s.email as string, subject: `New photos, ${monthLabel}`, html: digestEmail(photos, monthLabel, unsub), unsubscribe: unsub }
  })
  const result = await sendEmails(emails)
  if (result.error && result.sent === 0) {
    // Nothing went out: release the month so the next call can try again.
    await sql`DELETE FROM newsletter_sends WHERE month = ${monthKey}`
  }

  // Report to the site owner: what went out, and to whom.
  const list = subscribers.map((s) => s.email as string)
  await notifyOwner(
    result.error ? `Monthly update ${monthLabel}: problem sending` : `Monthly update ${monthLabel} sent`,
    [
      result.error
        ? `The monthly update for ${monthLabel} was sent to ${result.sent} of ${list.length} subscribers. Problem: ${result.error}`
        : `The monthly update for ${monthLabel} was sent to ${result.sent} ${result.sent === 1 ? "subscriber" : "subscribers"}, with ${photos.length} new ${photos.length === 1 ? "photo" : "photos"}.`,
      ...(result.sent === 0 && result.error ? ["Nothing went out, so it will try again at the next scheduled moment."] : []),
      ...(result.sent > 0 ? ["Sent to:", ...list.slice(0, result.sent)] : ["It was meant for:", ...list]),
    ],
  )
  return NextResponse.json({ ok: !result.error, photos: photos.length, subscribers: subscribers.length, ...result })
}
