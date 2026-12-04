import { canAccess } from "./access"
import { tagFences } from "./text"
import type { DocsIndex, IndexedDoc, IndexedSection } from "./types"

// Document lookup and content assembly for the fetch tool. Lookup returns null for
// unknown, excluded and inaccessible documents alike, so callers have one
// "not found" path and nothing to tell the cases apart.

const bySlugCache = new WeakMap<DocsIndex, Map<string, IndexedDoc>>()
const byIdCache = new WeakMap<DocsIndex, Map<string, IndexedDoc>>()

function slugMap(index: DocsIndex): Map<string, IndexedDoc> {
  let m = bySlugCache.get(index)
  if (!m) {
    m = new Map()
    // Visible locations only: a hidden page's URL isn't in the index, so it is "not found".
    for (const d of index.docs) for (const l of d.locations) m.set(l.slug, d)
    bySlugCache.set(index, m)
  }
  return m
}

function idMap(index: DocsIndex): Map<string, IndexedDoc> {
  let m = byIdCache.get(index)
  if (!m) {
    m = new Map(index.docs.map((d) => [d.docId, d]))
    byIdCache.set(index, m)
  }
  return m
}

export type ParsedUrl = { slug: string; section?: string }

// Accepts an absolute URL on this site, a path, a `.md` URL, with or without a
// #fragment (which becomes the section). Anything else, including other hosts
// and other schemes, is rejected.
export function parseDocUrl(input: string, baseUrl: string): ParsedUrl | null {
  let url: URL
  try {
    url = new URL(input.trim(), baseUrl)
  } catch {
    return null
  }
  if (url.host !== new URL(baseUrl).host || (url.protocol !== "http:" && url.protocol !== "https:")) return null

  const path = url.pathname.replace(/\.md$/, "").replace(/\/+$/, "")
  if (!path) return null
  // Slugs are matched as written in the nav: the latest version's are unprefixed,
  // other versions' carry their /<version> prefix, so a path is already a slug.
  const slug = path
  const section = url.hash ? decodeURIComponent(url.hash.slice(1)) : undefined
  return { slug, section: section || undefined }
}

export type DocRef = { documentId?: string; url?: string }

export type FoundDoc = { doc: IndexedDoc; section?: string }

export function findAccessibleDoc(index: DocsIndex, userRoles: string[], ref: DocRef, baseUrl: string): FoundDoc | null {
  let doc: IndexedDoc | undefined
  let section: string | undefined
  if (ref.documentId !== undefined) {
    doc = idMap(index).get(ref.documentId)
  } else if (ref.url !== undefined) {
    const parsed = parseDocUrl(ref.url, baseUrl)
    if (parsed) {
      doc = slugMap(index).get(parsed.slug)
      section = parsed.section
    }
  }
  if (!doc || !canAccess(doc, userRoles)) return null
  return { doc, section }
}

// The sections that make up a request: the whole page, or one heading plus the
// deeper headings nested under it. "" is the intro before the first heading.
export function sectionsFor(doc: IndexedDoc, sectionId?: string): IndexedSection[] | null {
  if (sectionId === undefined) return doc.sections
  const at = doc.sections.findIndex((s) => s.id === sectionId)
  if (at === -1) return null
  const head = doc.sections[at]
  if (head.level === 0) return [head]
  const out = [head]
  for (let i = at + 1; i < doc.sections.length && doc.sections[i].level > head.level; i++) out.push(doc.sections[i])
  return out
}

export type Assembled = {
  content: string
  truncated: boolean
  remainingSections: string[]
}

// Join sections up to maxChars, cutting only at a section boundary. A first
// section larger than the limit is cut at a line boundary instead, so a request
// always returns something.
export function assemble(sections: IndexedSection[], maxChars: number): Assembled {
  const parts: string[] = []
  let used = 0
  let taken = 0
  for (const s of sections) {
    const cost = s.markdown.length + (parts.length ? 2 : 0)
    if (parts.length > 0 && used + cost > maxChars) break
    if (parts.length === 0 && s.markdown.length > maxChars) {
      const cut = s.markdown.slice(0, maxChars)
      const nl = cut.lastIndexOf("\n")
      parts.push(nl > 0 ? cut.slice(0, nl) : cut)
      taken = 1
      used = maxChars
      return { content: parts.join("\n\n"), truncated: true, remainingSections: sections.slice(taken).map((x) => x.id).filter(Boolean) }
    }
    parts.push(s.markdown)
    used += cost
    taken++
  }
  const rest = sections.slice(taken)
  return { content: parts.join("\n\n"), truncated: rest.length > 0, remainingSections: rest.map((x) => x.id).filter(Boolean) }
}

// Site-relative links become absolute so they work outside the browser, and
// in-page `#anchor` links point at the page they came from. Code fences are left alone.
export function absolutizeLinks(markdown: string, baseUrl: string, pageUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, "")
  const page = pageUrl.replace(/#.*$/, "")
  return tagFences(markdown)
    .map(({ line, inFence }) =>
      inFence
        ? line
        : line
            .replace(/\]\((\/(?!\/)[^)\s]*)/g, (_m, p: string) => `](${origin}${p}`)
            .replace(/\]\((#[^)\s]*)/g, (_m, a: string) => `](${page}${a}`)
            .replace(/href="(\/(?!\/)[^"]*)"/g, (_m, p: string) => `href="${origin}${p}"`),
    )
    .join("\n")
}
