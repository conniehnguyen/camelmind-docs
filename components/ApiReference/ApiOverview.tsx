import Link from "next/link"
import type { ReactNode } from "react"
import type { ParsedSpec } from "@/lib/api-types"
import { MethodBadge } from "./MethodBadge"
import { ServerCards } from "./ServerCards"

type Props = {
  spec: ParsedSpec
  base?: string
}

export function ApiOverview({ spec, base = "/api-reference" }: Props) {
  const navigationTags = spec.tags.filter((tag) => tag.kind !== "badge" && tag.kind !== "audience")
  const renderTag = (tag: ParsedSpec["tags"][number], ancestry: string[] = []): ReactNode => {
    if (ancestry.includes(tag.name)) return null
    const children = navigationTags.filter((candidate) => candidate.parent === tag.name)
    if (!tag.operations.length && !children.length) return null
    const nextAncestry = [...ancestry, tag.name]
    const Heading = ancestry.length === 0 ? "h2" : "h3"
    return <section key={tag.name} style={{ marginLeft: `${Math.min(ancestry.length, 4) * 20}px` }}>
      <Heading className={`${ancestry.length === 0 ? "text-lg" : "text-base"} font-semibold text-gray-900 dark:text-gray-100 mb-1`}>{tag.summary ?? tag.name}</Heading>
      {tag.description && <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{tag.description}</p>}
      {tag.operations.length > 0 && <div className="rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">{tag.operations.map((op) => <Link key={op.operationId} href={`${base}/${op.tagSlug}/${op.operationId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-900/50 transition-colors group">
        <MethodBadge method={op.method} size="sm"/>
        <code className="text-sm font-mono text-gray-700 dark:text-gray-300 group-hover:text-gray-900 dark:group-hover:text-gray-100 flex-1">{op.path}</code>
        <span className="text-sm text-gray-500 dark:text-gray-400 hidden sm:block">{op.summary}</span>
        {op.tags.filter((name) => spec.tags.some((meta) => meta.name === name && (meta.kind === "badge" || meta.kind === "audience"))).map((name) => { const meta = spec.tags.find((candidate) => candidate.name === name)!; return <span key={name} className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800">{meta.summary ?? meta.name}</span> })}
        {op.deprecated && <span className="text-[10px] font-medium text-amber-500 uppercase tracking-wide">deprecated</span>}
      </Link>)}</div>}
      {children.length > 0 && <div className="space-y-8">{children.map((child) => renderTag(child, nextAncestry))}</div>}
    </section>
  }
  return (
    <div className="flex-1 px-8 py-8 max-w-4xl overflow-y-auto">
      <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-50 mb-2">{spec.info.title}</h1>
      <p className="mb-5 text-xs text-gray-400">OpenAPI {spec.openapiVersion}</p>

      {spec.info.description && (
        <p className="text-gray-600 dark:text-gray-400 mb-6 leading-relaxed whitespace-pre-line max-w-2xl">
          {spec.info.description}
        </p>
      )}

      <ServerCards servers={spec.servers} />

      {/* Tag groups */}
      <div className="space-y-8">
        {navigationTags.filter((tag) => !tag.parent || !navigationTags.some((candidate) => candidate.name === tag.parent)).map((tag) => renderTag(tag))}
      </div>
    </div>
  )
}
