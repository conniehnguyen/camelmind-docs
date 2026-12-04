"use client"

import { useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"

type Props = {
  pageTitle: string
  pageSlug: string
  selectedText: string
  preview: ReactNode
  onCancel: () => void
  onSuccess: () => void
}

export function CommentForm({ pageTitle, pageSlug, selectedText, preview, onCancel, onSuccess }: Props) {
  const [comment, setComment] = useState("")
  const [allowFollowUp, setAllowFollowUp] = useState(false)
  const [email, setEmail] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return
      e.stopPropagation()
      onCancel()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onCancel])

  async function handleSubmit() {
    const trimmedComment = comment.trim()
    const trimmedEmail = email.trim()
    if (!trimmedComment) return
    if (allowFollowUp && !trimmedEmail) return

    setSubmitting(true)
    setErrorMessage("")
    try {
      const res = await fetch("/api/feedback/comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageTitle,
          pageSlug,
          selectedText,
          comment: trimmedComment,
          allowFollowUp,
          email: allowFollowUp ? trimmedEmail : "",
        }),
      })
      if (!res.ok) throw new Error("Request failed")
      onSuccess()
    } catch {
      setErrorMessage("Couldn't send your comment. Please try again.")
      setSubmitting(false)
    }
  }

  return (
    <>
      <p className="text-sm font-semibold text-gray-900 dark:text-white mb-3">Comment on this text</p>
      <div className="mb-3">{preview}</div>
      <textarea
        ref={textareaRef}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="What's the issue, or what would help here?"
        rows={3}
        className="w-full resize-none rounded-md border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 px-3 py-2 text-sm text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-1 focus:ring-[var(--cm-active-border)] focus:border-[var(--cm-active-border)]"
      />
      <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700">
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={allowFollowUp}
            onChange={(e) => setAllowFollowUp(e.target.checked)}
            className="mt-0.5 accent-[var(--cm-active-border)]"
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Yes, it&apos;s okay to follow up by email.
          </span>
        </label>
        {allowFollowUp && (
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="mt-2 w-full rounded-md border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 px-3 py-2 text-sm text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-1 focus:ring-[var(--cm-active-border)] focus:border-[var(--cm-active-border)]"
          />
        )}
      </div>
      {errorMessage && (
        <p role="alert" className="mt-3 text-xs text-red-600 dark:text-red-400">
          {errorMessage}
        </p>
      )}
      <div className="mt-4 flex items-center gap-2">
        <button
          onClick={onCancel}
          disabled={submitting}
          className="flex-1 py-2 text-sm text-gray-600 bg-gray-100 rounded-md disabled:opacity-40 hover:enabled:bg-gray-200 hover:enabled:text-gray-900 dark:text-gray-400 dark:bg-gray-800 dark:hover:enabled:bg-gray-700 dark:hover:enabled:text-white transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={handleSubmit}
          disabled={submitting || !comment.trim() || (allowFollowUp && !email.trim())}
          className="flex-1 py-2 text-sm text-gray-600 bg-gray-100 rounded-md disabled:opacity-40 disabled:cursor-not-allowed hover:enabled:bg-gray-200 hover:enabled:text-gray-900 dark:text-gray-400 dark:bg-gray-800 dark:hover:enabled:bg-gray-700 dark:hover:enabled:text-white transition-colors"
        >
          {submitting ? "Sending…" : "Submit"}
        </button>
      </div>
    </>
  )
}
