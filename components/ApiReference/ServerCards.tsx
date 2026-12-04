"use client"

import { useState } from "react"
import { Globe, FlaskConical, Server, Copy, Check } from "lucide-react"
import type { ParsedServer } from "@/lib/api-types"

function metaFor(description?: string): { icon: typeof Globe; subtitle?: string } {
  const key = description?.toLowerCase() ?? ""
  if (key.includes("prod")) return { icon: Globe, subtitle: "Live environment" }
  if (key.includes("sandbox") || key.includes("test") || key.includes("stag")) {
    return { icon: FlaskConical, subtitle: "Testing environment" }
  }
  return { icon: Server, subtitle: undefined }
}

function ServerCard({ server }: { server: ParsedServer }) {
  const [copied, setCopied] = useState(false)
  const { icon: Icon, subtitle } = metaFor(server.description)

  function copy() {
    navigator.clipboard.writeText(server.url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/40 p-4">
      <div className="flex items-center gap-2 mb-0.5">
        <Icon size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {server.description ?? server.url}
        </span>
      </div>
      {subtitle && <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{subtitle}</p>}

      <div className="flex items-center justify-between gap-2 bg-white dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded px-2 py-1.5">
        <code className="text-xs text-gray-600 dark:text-gray-300 break-all">{server.url}</code>
        <button
          onClick={copy}
          className="shrink-0 p-1 text-gray-400 hover:text-gray-900 dark:text-gray-500 dark:hover:text-gray-100 transition-colors"
          title={copied ? "Copied" : "Copy endpoint"}
        >
          {copied ? <Check size={13} className="text-green-500" /> : <Copy size={13} />}
        </button>
      </div>
    </div>
  )
}

export function ServerCards({ servers }: { servers: ParsedServer[] }) {
  if (!servers.length) return null

  return (
    <div className="mb-10">
      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500 mb-3">
        API endpoints
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {servers.map((s) => (
          <ServerCard key={s.url} server={s} />
        ))}
      </div>
    </div>
  )
}
