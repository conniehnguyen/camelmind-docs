"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AppWindow, BookOpen, Check, ChevronDown, Code2, Copy, Plug, Terminal } from "lucide-react"

type Props = {
  name: string
  url: string
  mode: "public" | "private"
}

type CopyItem = {
  kind: "copy"
  key: string
  label: string
  icon: React.ReactNode
  value: string
}

type LinkItem = {
  kind: "link"
  key: string
  label: string
  icon: React.ReactNode
  href: string
}

type Item = CopyItem | LinkItem

export function McpConnect({ name, url, mode }: Props) {
  const [open, setOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onClick)
    return () => document.removeEventListener("mousedown", onClick)
  }, [open])

  const claudeCommand = `claude mcp add --transport http ${name} ${url}`

  // Cursor's one-click MCP install deep link: cursor://anysphere.cursor-deeplink/mcp/install
  // takes the server name as a query param and the server's own config (not the
  // `.cursor/mcp.json` file's mcpServers wrapper) base64-encoded as JSON.
  const cursorServerConfig =
    mode === "private" ? { url, auth: { CLIENT_ID: "YOUR_CLIENT_ID", scopes: ["openid"] } } : { url }
  const cursorDeepLink = `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(btoa(JSON.stringify(cursorServerConfig)))}`

  // VS Code's one-click MCP install deep link: vscode:mcp/install takes the
  // server entry (name, type, url) as a single percent-encoded JSON object,
  // the same shape used in a .vscode/mcp.json `servers` entry.
  const vscodeDeepLink = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type: "http", url }))}`

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1500)
    } catch {
      // Clipboard API unavailable (e.g. insecure context) — nothing to fall back to.
    }
  }

  const items: Item[] = [
    { kind: "copy", key: "url", label: "Copy MCP server URL", icon: <Copy size={14} />, value: url },
    { kind: "copy", key: "claude", label: "Copy Claude Code install command", icon: <Terminal size={14} />, value: claudeCommand },
    { kind: "link", key: "cursor", label: "Connect to Cursor", icon: <AppWindow size={14} />, href: cursorDeepLink },
    { kind: "link", key: "vscode", label: "Connect to VS Code", icon: <Code2 size={14} />, href: vscodeDeepLink },
  ]

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 transition-colors"
      >
        <Plug size={14} />
        Connect to MCP
        <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-2 w-72 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg shadow-lg z-50 py-1 border border-gray-200 dark:border-gray-800">
          {items.map((item) =>
            item.kind === "link" ? (
              <a
                key={item.key}
                href={item.href}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                {item.icon}
                {item.label}
              </a>
            ) : (
              <button
                key={item.key}
                onClick={() => copy(item.key, item.value)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                <span className="flex items-center gap-2 text-gray-700 dark:text-gray-300">
                  {item.icon}
                  {item.label}
                </span>
                {copiedKey === item.key && <Check size={14} className="text-green-600 shrink-0" />}
              </button>
            ),
          )}
          <div className="border-t border-gray-200 dark:border-gray-800 mt-1 pt-1">
            <Link
              href="/features/mcp-server"
              className="flex items-center gap-2 px-3 py-2 text-sm text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
            >
              <BookOpen size={14} />
              View setup guide
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
