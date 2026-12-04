// Shapes of generated/docs-index.json, the build-time index the MCP server reads.
// Plain data only (no functions, no Dates) so the file round-trips through JSON.

export const INDEX_SCHEMA_VERSION = 1

export type IndexMode = "public" | "private"

export type DocLocation = {
  slug: string
  roles: string[]
}

export type OutlineEntry = {
  id: string
  text: string
  level: number
}

// One heading-delimited slice of a page. `markdown` is the same text /api/llms
// serves for that slice (partials resolved, <LLMIgnore> dropped). Sections are
// flat: a heading's section ends at the next heading of any level; `level` lets
// retrieval gather descendants.
export type IndexedSection = {
  id: string            // heading anchor; "" for the intro before the first heading
  level: number         // 0 for the intro
  headingPath: string[]
  markdown: string
}

export type IndexedDoc = {
  docId: string         // "<version>:<file without content/ and .mdx>"
  version: string
  versionLabel: string
  beta: boolean
  file: string
  title: string
  description?: string
  breadcrumb: string[]
  locations: DocLocation[]   // visible nav slugs serving this file in this version, in nav order
  lastUpdated?: string
  outline: OutlineEntry[]
  sections: IndexedSection[]
}

export type IndexedChunk = {
  chunkId: string       // "<docId>#<sectionId>~<n>"
  docId: string
  sectionId: string
  headingPath: string[]
  text: string          // section text with MDX component tags reduced to plain text
}

export type DocsIndex = {
  schemaVersion: number
  // The mode this index was built for. A public index holds only role-free pages
  // and nothing else; the server refuses an index built for a different mode.
  mode: IndexMode
  defaultVersion: string
  docs: IndexedDoc[]
  chunks: IndexedChunk[]
}
