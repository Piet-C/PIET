import sql from "@/lib/db"
import { ensureNewsletterTables, SITE_URL } from "@/lib/newsletter"

export const dynamic = "force-dynamic"

function page(message: string, form?: string) {
  return new Response(
    `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Piet World</title></head>
<body style="margin:0;background:#0b0b0b;color:#e8e8e8;font-family:Helvetica,Arial,sans-serif;display:grid;place-items:center;min-height:100vh;">
<div style="max-width:420px;padding:24px;text-align:center;">
<div style="letter-spacing:6px;font-size:15px;color:#fff;margin-bottom:24px;">PIET WORLD</div>
<p style="font-size:16px;line-height:24px;">${message}</p>${form ?? ""}
<p style="margin-top:28px;"><a href="${SITE_URL}" style="color:#9a9a9a;font-size:14px;">Back to piet.world</a></p>
</div></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  )
}

async function unsubscribe(token: string | null) {
  if (!token || !/^[a-f0-9]{32,80}$/.test(token)) return false
  await ensureNewsletterTables()
  const rows = await sql`
    UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = now()
    WHERE token = ${token} RETURNING id`
  return rows.length > 0
}

// The link in the email opens this page with a button. (Some mail apps open links by themselves
// to check them, so a link alone must not unsubscribe anybody.)
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? ""
  if (token === "test") return page("This was a test email, so this link doesn't unsubscribe anyone. In the real monthly email, this is where subscribers stop the emails.")
  if (!/^[a-f0-9]{32,80}$/.test(token)) return page("This unsubscribe link is not valid.")
  return page(
    "Stop receiving the monthly email with new photographs?",
    `<form method="POST" action="/api/unsubscribe?token=${token}"><button type="submit" style="margin-top:8px;background:#fff;color:#000;border:0;border-radius:999px;padding:12px 24px;font-size:15px;cursor:pointer;">Unsubscribe</button></form>`,
  )
}

// The button above, and the one-click unsubscribe that mail apps like Gmail offer, both land here.
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token")
  if (token === "test") return page("This was a test email, so nobody was unsubscribed.")
  const ok = await unsubscribe(token)
  return page(ok ? "You're unsubscribed. You won't get any more emails." : "This unsubscribe link is not valid.")
}
