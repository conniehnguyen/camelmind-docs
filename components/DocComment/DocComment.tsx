"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { MessageSquarePlus } from "lucide-react"
import { CommentForm } from "./CommentForm"

const MAX_SELECTED_TEXT = 1000

type ButtonPos = { top: number; left: number }
type Status = "idle" | "selected" | "open" | "done"

type Props = {
  pageTitle: string
  pageSlug: string
}

function truncate(text: string): string {
  return text.length > MAX_SELECTED_TEXT ? `${text.slice(0, MAX_SELECTED_TEXT)}…` : text
}

// The top nav isn't scrollable chrome — it sits above the scrolling doc body
// at a fixed screen position, so anchored elements must never be clamped above it.
function getTopBoundary(): number {
  const nav = document.querySelector('nav[aria-label="Main"]')
  return (nav ? nav.getBoundingClientRect().bottom : 0) + 8
}

function computeButtonPos(rect: DOMRect): ButtonPos {
  const minTop = getTopBoundary()
  const left = Math.min(Math.max(rect.left, 8), window.innerWidth - 328)
  const preferredTop = rect.top - 44 >= minTop ? rect.top - 44 : rect.bottom + 8
  const top = Math.max(preferredTop, minTop)
  return { top, left }
}

export function DocComment({ pageTitle, pageSlug }: Props) {
  const [status, setStatus] = useState<Status>("idle")
  const [selectedText, setSelectedText] = useState("")
  const [buttonPos, setButtonPos] = useState<ButtonPos | null>(null)
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches
  )
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectionRangeRef = useRef<Range | null>(null)
  const rafId = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (dismissTimer.current) clearTimeout(dismissTimer.current)
      if (rafId.current) cancelAnimationFrame(rafId.current)
    }
  }, [])

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const onChange = () => setIsMobile(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])

  const checkSelection = useCallback(() => {
    if (status === "open") return
    const selection = window.getSelection()
    const text = selection?.toString() ?? ""
    const container = document.querySelector("[data-doc-content]")

    if (!selection || selection.isCollapsed || !text.trim() || !container) {
      selectionRangeRef.current = null
      setStatus("idle")
      setButtonPos(null)
      return
    }

    const anchorOk = selection.anchorNode && container.contains(selection.anchorNode)
    const focusOk = selection.focusNode && container.contains(selection.focusNode)
    if (!anchorOk || !focusOk) {
      selectionRangeRef.current = null
      setStatus("idle")
      setButtonPos(null)
      return
    }

    const range = selection.getRangeAt(0).cloneRange()
    selectionRangeRef.current = range

    setSelectedText(truncate(text))
    setButtonPos(computeButtonPos(range.getBoundingClientRect()))
    setStatus("selected")
  }, [status])

  useEffect(() => {
    document.addEventListener("pointerup", checkSelection)
    document.addEventListener("keyup", checkSelection)
    return () => {
      document.removeEventListener("pointerup", checkSelection)
      document.removeEventListener("keyup", checkSelection)
    }
  }, [checkSelection])

  // Keep the button/dialog anchored to the highlighted text as the doc body
  // scrolls, instead of staying frozen at the viewport position it opened at.
  useEffect(() => {
    if (status === "idle") return
    function reposition() {
      if (rafId.current) return
      rafId.current = requestAnimationFrame(() => {
        rafId.current = null
        const range = selectionRangeRef.current
        if (!range) return
        setButtonPos(computeButtonPos(range.getBoundingClientRect()))
      })
    }
    document.addEventListener("scroll", reposition, { capture: true, passive: true })
    window.addEventListener("resize", reposition)
    return () => {
      document.removeEventListener("scroll", reposition, { capture: true })
      window.removeEventListener("resize", reposition)
    }
  }, [status])

  function handleOpen() {
    setStatus("open")
  }

  function handleCancel() {
    window.getSelection()?.removeAllRanges()
    selectionRangeRef.current = null
    setStatus("idle")
    setButtonPos(null)
  }

  function handleSuccess() {
    window.getSelection()?.removeAllRanges()
    setStatus("done")
    dismissTimer.current = setTimeout(() => setStatus("idle"), 3000)
  }

  const DIALOG_WIDTH = 320
  const MARGIN = 8
  const desktopDialogStyle = (() => {
    const anchorTop = buttonPos?.top ?? 100
    const anchorLeft = buttonPos?.left ?? 100
    if (typeof window === "undefined") return { top: anchorTop, left: anchorLeft }
    const left = Math.min(Math.max(anchorLeft, MARGIN), window.innerWidth - DIALOG_WIDTH - MARGIN)
    // Leave at least 160px of room below the anchor for the dialog itself; if the
    // dialog is still taller than that, it scrolls internally (maxHeight below)
    // rather than overflowing past the bottom of the viewport. The lower bound
    // is the top nav's bottom edge, not 0 — the nav sits above the scrolling
    // doc body at a fixed screen position, so the dialog must never cover it.
    const top = Math.min(Math.max(anchorTop, getTopBoundary()), window.innerHeight - MARGIN - 160)
    const maxHeight = window.innerHeight - top - MARGIN
    return { top, left, maxHeight }
  })()

  return (
    <div data-print="hide" className="relative">
      {status === "selected" && buttonPos && (
        <button
          onClick={handleOpen}
          style={{ position: "fixed", top: buttonPos.top, left: buttonPos.left }}
          className="z-[150] flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white border border-gray-200 dark:bg-[#1a1d23] dark:border-gray-700 text-gray-900 dark:text-white shadow-lg hover:border-gray-400 dark:hover:border-gray-500 transition-colors"
        >
          <MessageSquarePlus size={14} strokeWidth={1.75} />
          Comment
        </button>
      )}

      {status === "open" && (
        <>
          <div
            className={isMobile ? "fixed inset-0 bg-black/50 z-[150]" : "hidden"}
            onClick={handleCancel}
          />
          <div
            role="dialog"
            aria-label="Comment on selected text"
            style={isMobile ? undefined : desktopDialogStyle}
            className={
              isMobile
                ? "fixed inset-x-0 bottom-0 z-[150] bg-white dark:bg-[#1a1d23] border-t border-gray-200 dark:border-gray-700 rounded-t-xl p-5 max-h-[85vh] overflow-y-auto"
                : "fixed z-[150] w-80 bg-white dark:bg-[#1a1d23] border border-gray-200 dark:border-gray-700 rounded-lg p-5 shadow-lg overflow-y-auto"
            }
          >
            <CommentForm
              pageTitle={pageTitle}
              pageSlug={pageSlug}
              selectedText={selectedText}
              preview={
                <blockquote
                  className="text-xs text-gray-500 dark:text-gray-400 border-l-2 pl-2.5 max-h-24 overflow-y-auto whitespace-pre-wrap"
                  style={{ borderColor: "var(--cm-active-border)" }}
                >
                  {selectedText}
                </blockquote>
              }
              onCancel={handleCancel}
              onSuccess={handleSuccess}
            />
          </div>
        </>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {status === "done" && "Comment sent. Thank you."}
      </div>
      {status === "done" && buttonPos && (
        <div
          style={{ position: "fixed", top: buttonPos.top, left: buttonPos.left }}
          className="z-[150] px-2.5 py-1.5 rounded-md text-xs font-medium bg-white border border-gray-200 dark:bg-[#1a1d23] dark:border-gray-700 text-gray-500 dark:text-gray-400 shadow-lg"
        >
          Comment sent — thanks!
        </div>
      )}
    </div>
  )
}
