import { NextRequest, NextResponse } from "next/server"
import { dispatchNotification, escapeMrkdwn } from "@/lib/notify"

const MAX_SELECTED_TEXT = 1000
const MAX_COMMENT = 4000
const MAX_TITLE_OR_SLUG = 500

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength
}

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const { pageTitle, pageSlug, selectedText, comment, allowFollowUp, email } = body as Record<string, unknown>

  if (!isNonEmptyString(pageTitle, MAX_TITLE_OR_SLUG) || !isNonEmptyString(pageSlug, MAX_TITLE_OR_SLUG)) {
    return NextResponse.json({ error: "pageTitle and pageSlug are required" }, { status: 400 })
  }
  if (!isNonEmptyString(selectedText, MAX_SELECTED_TEXT * 2)) {
    return NextResponse.json({ error: "selectedText is required" }, { status: 400 })
  }
  if (!isNonEmptyString(comment, MAX_COMMENT)) {
    return NextResponse.json({ error: "comment is required" }, { status: 400 })
  }
  const followUp = allowFollowUp === true
  if (followUp && !isNonEmptyString(email, 320)) {
    return NextResponse.json({ error: "email is required when follow-up is enabled" }, { status: 400 })
  }
  if (email !== undefined && typeof email === "string" && email.trim() && !email.includes("@")) {
    return NextResponse.json({ error: "email is invalid" }, { status: 400 })
  }

  const trimmedComment = (comment as string).trim()
  const trimmedEmail = followUp && typeof email === "string" ? email.trim() : ""
  const trimmedSelectedText = (selectedText as string).trim()
  const quotedSelection =
    trimmedSelectedText.length > MAX_SELECTED_TEXT
      ? `${trimmedSelectedText.slice(0, MAX_SELECTED_TEXT)}… (truncated)`
      : trimmedSelectedText

  const { delivered } = await dispatchNotification({
    subject: `💬 Doc Comment: ${pageTitle as string}`,
    text: [
      "💬 Doc Comment",
      `Page: ${pageTitle}`,
      `Path: ${pageSlug}`,
      `Follow-up OK: ${followUp ? "Yes" : "No"}`,
      ...(followUp && trimmedEmail ? [`Email: ${trimmedEmail}`] : []),
      `Selected text: ${quotedSelection}`,
      `Comment: ${trimmedComment}`,
    ].join("\n"),
    slackBlocks: [
      {
        type: "section",
        text: { type: "mrkdwn", text: "💬 *Doc Comment*" },
      },
      {
        type: "section",
        fields: [
          { type: "mrkdwn", text: `*Page:*\n${escapeMrkdwn(pageTitle as string)}` },
          { type: "mrkdwn", text: `*Path:*\n\`${escapeMrkdwn(pageSlug as string)}\`` },
          { type: "mrkdwn", text: `*Follow-up OK:*\n${followUp ? "Yes" : "No"}` },
          ...(followUp && trimmedEmail ? [{ type: "mrkdwn", text: `*Email:*\n${escapeMrkdwn(trimmedEmail)}` }] : []),
        ],
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: `*Selected text:*\n> ${escapeMrkdwn(quotedSelection).replace(/\n/g, "\n> ")}` },
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: `*Comment:*\n${escapeMrkdwn(trimmedComment)}` },
      },
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: new Date().toISOString() }],
      },
    ],
  })

  if (!delivered) {
    return NextResponse.json({ error: "No notification destination is configured" }, { status: 503 })
  }

  return NextResponse.json({ ok: true })
}
