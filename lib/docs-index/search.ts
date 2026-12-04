import MiniSearch, { type SearchOptions, type SearchResult } from "minisearch"
import { canAccess, urlFor } from "./access"
import type { DocsIndex, IndexedChunk, IndexedDoc } from "./types"

// Lexical search over heading-section chunks (MiniSearch), with filter-before-
// ranking access control: each distinct set of relevant roles gets its own index
// containing only chunks that role set may read. Scores, counts and "other
// version" hints therefore never touch content the user can't see.

export type SearchParams = {
  query: string
  version?: string
  limit: number
}

export type SearchHit = {
  docId: string
  sectionId: string
  title: string
  heading: string
  breadcrumb: string[]
  excerpt: string
  url: string
  version: string
  versionLabel: string
  beta: boolean
}

export type SearchOutcome = {
  hits: SearchHit[]
  versionNote?: string
}

type Engine = {
  mini: MiniSearch
  chunks: Map<string, IndexedChunk>
  docs: Map<string, IndexedDoc>
}

const FIELD_BOOST = { title: 3, heading: 2, body: 1 }
const IDENTIFIER_BONUS = 0.5   // x best score, per identifier found verbatim
const PHRASE_BONUS = 0.75      // x best score, per quoted phrase found verbatim
const MAX_CHUNKS_PER_DOC = 2
const EXCERPT_CHARS = 300
const CANDIDATES = 100

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "how", "i", "if",
  "in", "is", "it", "me", "my", "of", "on", "or", "should", "that", "the", "this", "to", "was", "we",
  "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
])

function processTerm(term: string): string | null {
  const t = term.toLowerCase()
  return STOP_WORDS.has(t) ? null : t
}

// ---------------------------------------------------------------------------
// Per-role-set engines

const enginesByIndex = new WeakMap<DocsIndex, Map<string, Engine>>()
const knownRolesByIndex = new WeakMap<DocsIndex, Set<string>>()

function knownRoles(index: DocsIndex): Set<string> {
  let known = knownRolesByIndex.get(index)
  if (!known) {
    known = new Set(index.docs.flatMap((d) => d.locations.flatMap((l) => l.roles)))
    knownRolesByIndex.set(index, known)
  }
  return known
}

// Only roles that some location actually names change what a user can read, so
// the cache key is the user's roles intersected with those: at most 2^n sets.
export function roleSetKey(index: DocsIndex, userRoles: string[]): string {
  const known = knownRoles(index)
  return [...new Set(userRoles.filter((r) => known.has(r)))].sort().join(",")
}

function engineFor(index: DocsIndex, userRoles: string[]): Engine {
  let byKey = enginesByIndex.get(index)
  if (!byKey) {
    byKey = new Map()
    enginesByIndex.set(index, byKey)
  }
  const key = roleSetKey(index, userRoles)
  let engine = byKey.get(key)
  if (!engine) {
    engine = buildEngine(index, key ? key.split(",") : [])
    byKey.set(key, engine)
  }
  return engine
}

function buildEngine(index: DocsIndex, roles: string[]): Engine {
  const docs = new Map<string, IndexedDoc>()
  for (const d of index.docs) if (canAccess(d, roles)) docs.set(d.docId, d)

  const chunks = new Map<string, IndexedChunk>()
  const records: { id: string; docId: string; title: string; heading: string; body: string }[] = []
  for (const c of index.chunks) {
    const doc = docs.get(c.docId)
    if (!doc) continue
    chunks.set(c.chunkId, c)
    records.push({
      id: c.chunkId,
      docId: c.docId,
      title: doc.title,
      heading: c.headingPath.join(" > "),
      body: c.text,
    })
  }

  const mini = new MiniSearch({
    fields: ["title", "heading", "body"],
    storeFields: ["docId"],
    processTerm,
  })
  mini.addAll(records)
  return { mini, chunks, docs }
}

// ---------------------------------------------------------------------------
// Query parsing

export type ParsedQuery = {
  text: string            // what MiniSearch sees: the query without quote marks
  phrases: string[]       // quoted phrases, matched verbatim for a bonus
  identifiers: string[]   // config names / error strings, matched verbatim for a bonus
}

const stripEdges = (token: string) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")

function isIdentifier(token: string): boolean {
  if (token.length < 4 || !/\p{L}/u.test(token)) return false
  return /[-_.:/]/.test(token) || /[a-z][A-Z]/.test(token)
}

export function parseQuery(raw: string): ParsedQuery {
  const phrases: string[] = []
  const withoutQuotes = raw.replace(/"([^"]+)"/g, (_m, p: string) => {
    const phrase = p.trim()
    if (phrase) phrases.push(phrase)
    return ` ${phrase} `
  })
  const identifiers = withoutQuotes
    .split(/\s+/)
    .map(stripEdges)
    .filter(isIdentifier)
  return { text: withoutQuotes.replace(/\s+/g, " ").trim(), phrases, identifiers: [...new Set(identifiers)] }
}

// ---------------------------------------------------------------------------
// Excerpts

function cleanExcerptText(text: string): string {
  const flatten = (t: string) =>
    t
      .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  // The heading is returned as its own field, so the excerpt shows the body. A
  // section that is nothing but its heading falls back to the heading text.
  const body = flatten(text.replace(/^ {0,3}#{1,6}\s+.*$/gm, " "))
  return body || flatten(text.replace(/^ {0,3}#{1,6}\s+/gm, ""))
}

export function makeExcerpt(text: string, matchedTerms: string[], max = EXCERPT_CHARS): string {
  const clean = cleanExcerptText(text)
  if (clean.length <= max) return clean
  const lower = clean.toLowerCase()
  let at = -1
  for (const t of matchedTerms) {
    const i = lower.indexOf(t.toLowerCase())
    if (i !== -1 && (at === -1 || i < at)) at = i
  }
  let start = at === -1 ? 0 : Math.max(0, at - Math.floor(max / 3))
  let end = Math.min(clean.length, start + max)
  if (end === clean.length) start = Math.max(0, end - max)
  // Snap to word boundaries so the excerpt doesn't open or close mid-word.
  if (start > 0) {
    const sp = clean.indexOf(" ", start)
    if (sp !== -1 && sp < start + 30) start = sp + 1
  }
  if (end < clean.length) {
    const sp = clean.lastIndexOf(" ", end)
    if (sp > end - 30 && sp > start) end = sp
  }
  return `${start > 0 ? "…" : ""}${clean.slice(start, end).trim()}${end < clean.length ? "…" : ""}`
}

// ---------------------------------------------------------------------------
// Search

type Scored = { id: string; score: number; terms: string[] }

export function searchDocs(
  index: DocsIndex,
  userRoles: string[],
  params: SearchParams,
  baseUrl: string,
): SearchOutcome {
  const engine = engineFor(index, userRoles)
  const parsed = parseQuery(params.query)

  const allowedDocs = new Set<string>()
  for (const d of engine.docs.values()) {
    if (params.version && d.version !== params.version) continue
    allowedDocs.add(d.docId)
  }

  const options: SearchOptions = {
    boost: FIELD_BOOST,
    prefix: (term: string) => term.length >= 4,
    fuzzy: (term: string) => (term.length >= 5 ? 0.15 : false),
    filter: (r: SearchResult) => allowedDocs.has(r.docId as string),
  }

  const scores = new Map<string, Scored>()
  const bump = (id: string, score: number, terms: string[]) => {
    const cur = scores.get(id)
    if (cur) {
      cur.score += score
      cur.terms.push(...terms)
    } else {
      scores.set(id, { id, score, terms: [...terms] })
    }
  }

  for (const r of engine.mini.search(parsed.text, { ...options, combineWith: "OR" })) {
    bump(String(r.id), r.score, r.terms)
  }

  let ranked = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, CANDIDATES)

  // Exact-match bonus: identifiers and quoted phrases found verbatim in the chunk.
  if ((parsed.identifiers.length || parsed.phrases.length) && ranked.length) {
    const top = ranked[0].score
    for (const r of ranked) {
      const chunk = engine.chunks.get(r.id)!
      const haystack = `${chunk.headingPath.join(" ")}\n${chunk.text}`.toLowerCase()
      for (const id of parsed.identifiers) if (haystack.includes(id.toLowerCase())) r.score += top * IDENTIFIER_BONUS
      for (const ph of parsed.phrases) if (haystack.includes(ph.toLowerCase())) r.score += top * PHRASE_BONUS
    }
    ranked = ranked.sort((a, b) => b.score - a.score)
  }

  // Spread across documents.
  const perDoc = new Map<string, number>()
  const picked: Scored[] = []
  for (const r of ranked) {
    const chunk = engine.chunks.get(r.id)!
    const n = perDoc.get(chunk.docId) ?? 0
    if (n >= MAX_CHUNKS_PER_DOC) continue
    perDoc.set(chunk.docId, n + 1)
    picked.push(r)
    if (picked.length >= params.limit) break
  }

  const hits: SearchHit[] = []
  for (const r of picked) {
    const chunk = engine.chunks.get(r.id)!
    const doc = engine.docs.get(chunk.docId)!
    const url = urlFor(doc, userRoles, baseUrl, chunk.sectionId || undefined)
    if (!url) continue // unreachable: the engine only holds accessible docs
    hits.push({
      docId: doc.docId,
      sectionId: chunk.sectionId,
      title: doc.title,
      heading: chunk.headingPath[chunk.headingPath.length - 1] ?? "",
      breadcrumb: doc.breadcrumb,
      excerpt: makeExcerpt(chunk.text, [...new Set(r.terms)]),
      url,
      version: doc.version,
      versionLabel: doc.versionLabel,
      beta: doc.beta,
    })
  }

  return { hits, versionNote: params.version ? undefined : versionNoteFor(hits) }
}

// Only computed from hits the user may see, so it can't hint at hidden versions.
function versionNoteFor(hits: SearchHit[]): string | undefined {
  const versions: SearchHit[] = []
  for (const h of hits.slice(0, 5)) if (!versions.some((v) => v.version === h.version)) versions.push(h)
  if (versions.length < 2) return undefined
  const names = versions.map((v) => `${v.version}${v.beta ? " (Beta)" : ""}`)
  return `Results span ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}. Ask the user which version they use.`
}
