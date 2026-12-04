import type { NavConfig } from "@/lib/nav-types"
import { walkNavLocations, type NavLocation } from "./nav-walk"
import { scanHeadings, splitSections, reduceMdx, splitByTokens } from "./text"
import {
  INDEX_SCHEMA_VERSION,
  type DocsIndex,
  type IndexedChunk,
  type IndexedDoc,
  type IndexMode,
  type OutlineEntry,
} from "./types"

// Pure index construction: everything that touches the filesystem comes in
// through BuildDeps, so the rules (one doc per version+file, hidden locations,
// opt-outs, public-only filtering) can be checked with in-memory fixtures.

export type BuildVersion = {
  id: string
  label: string
  stable: boolean
}

export type LoadedFile = {
  title?: string
  description?: string
  mcp?: boolean
  // Page source with partials resolved but nothing stripped: <LLMIgnore> blocks
  // included, because they render on the site and affect heading anchors.
  resolvedSource: string
  lastUpdated?: string
}

export type BuildDeps = {
  mode: IndexMode
  versions: BuildVersion[]
  navFor: (versionId: string) => NavConfig
  loadFile: (file: string) => LoadedFile
  // processForLLM: <LLMIgnore> stripped, <LLMOnly> unwrapped.
  toLlmText: (resolvedSource: string) => string
}

export function docIdFor(version: string, file: string): string {
  return `${version}:${file.replace(/^content\//, "").replace(/\.mdx?$/, "")}`
}

// A heading section whose heading is toc:exclude'd still gets an id (anchors
// stay in sync with the site) but is left off the outline.
function buildOutline(headings: ReturnType<typeof scanHeadings>): OutlineEntry[] {
  return headings
    .filter((h) => !h.ignored && !h.tocExcluded && (h.level === 2 || h.level === 3))
    .map((h) => ({ id: h.id, text: h.text, level: h.level }))
}

export function buildDocsIndex(deps: BuildDeps): DocsIndex {
  const docs: IndexedDoc[] = []
  const chunks: IndexedChunk[] = []

  for (const version of deps.versions) {
    const locations = walkNavLocations(deps.navFor(version.id), version.id)

    const byFile = new Map<string, NavLocation[]>()
    for (const loc of locations) {
      const list = byFile.get(loc.file)
      if (list) list.push(loc)
      else byFile.set(loc.file, [loc])
    }

    for (const [file, all] of byFile) {
      // Hidden locations never reach the index. In public mode neither does any
      // location with a role, so a gated page's text is not in the file at all.
      const visible = all.filter((l) => !l.hidden && (deps.mode === "private" || l.roles.length === 0))
      if (visible.length === 0) continue

      let loaded: LoadedFile
      try {
        loaded = deps.loadFile(file)
      } catch (err) {
        throw new Error(`docs-index: cannot load ${file} (${version.id}): ${(err as Error).message}`)
      }
      if (loaded.mcp === false) continue

      const docId = docIdFor(version.id, file)
      let sections
      let headings
      try {
        headings = scanHeadings(loaded.resolvedSource)
        sections = splitSections(deps.toLlmText(loaded.resolvedSource), headings)
      } catch (err) {
        throw new Error(`docs-index: cannot section ${file} (${version.id}): ${(err as Error).message}`)
      }

      const primary = visible[0]
      docs.push({
        docId,
        version: version.id,
        versionLabel: version.label,
        beta: !version.stable,
        file,
        title: loaded.title || primary.label,
        ...(loaded.description ? { description: loaded.description } : {}),
        breadcrumb: primary.breadcrumb,
        locations: visible.map((l) => ({ slug: l.slug, roles: deps.mode === "public" ? [] : l.roles })),
        ...(loaded.lastUpdated ? { lastUpdated: loaded.lastUpdated } : {}),
        outline: buildOutline(headings),
        sections,
      })

      for (const section of sections) {
        const text = reduceMdx(section.markdown)
        if (!text) continue
        splitByTokens(text).forEach((part, n) => {
          chunks.push({
            chunkId: `${docId}#${section.id}~${n}`,
            docId,
            sectionId: section.id,
            headingPath: section.headingPath,
            text: part,
          })
        })
      }
    }
  }

  // Same rule as loadNav(): the unversioned site follows the first stable version.
  const defaultVersion = (deps.versions.find((v) => v.stable) ?? deps.versions[0])?.id ?? ""

  return { schemaVersion: INDEX_SCHEMA_VERSION, mode: deps.mode, defaultVersion, docs, chunks }
}
