import { NextRequest, NextResponse } from "next/server"
import { dispatchNotification, escapeMrkdwn } from "@/lib/notify"

export async function POST(req: NextRequest) {
  const { rating, reason, allowFollowUp, email, pageTitle, pageSlug } = await req.json()

  const emoji = rating === "positive" ? "👍" : "👎"
  const ratingLabel = rating === "positive" ? "Helpful" : "Not helpful"
  const followUpLine = allowFollowUp ? "Yes" : "No"

  const { delivered } = await dispatchNotification({
    subject: `${emoji} Doc Feedback — ${ratingLabel}: ${pageTitle}`,
    text: [
      `${emoji} Doc Feedback — ${ratingLabel}`,
      `Page: ${pageTitle}`,
      `Path: ${pageSlug}`,
      `Reason: ${reason || "—"}`,
      `Follow-up OK: ${followUpLine}`,
      ...(allowFollowUp && email ? [`Email: ${email}`] : []),
    ].join("\n"),
    slackBlocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `${emoji} *Doc Feedback — ${ratingLabel}*`,
        },
      },
      {
        type: "section",
        fields: [
          { type: "mrkdwn", text: `*Page:*\n${escapeMrkdwn(pageTitle)}` },
          { type: "mrkdwn", text: `*Path:*\n\`${escapeMrkdwn(pageSlug)}\`` },
          { type: "mrkdwn", text: `*Reason:*\n${escapeMrkdwn(reason || "—")}` },
          { type: "mrkdwn", text: `*Follow-up OK:*\n${followUpLine}` },
          ...(allowFollowUp && email ? [{ type: "mrkdwn", text: `*Email:*\n${escapeMrkdwn(email)}` }] : []),
        ],
      },
    ],
  })

  if (!delivered) {
    return NextResponse.json({ error: "No notification destination is configured" }, { status: 503 })
  }

  return NextResponse.json({ ok: true })
}
