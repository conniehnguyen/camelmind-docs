import GithubSlugger from "github-slugger"
import { estimateTokens } from "@/lib/rag-check/chunk"

// Pure text helpers for the docs index: heading discovery that matches the live
// site's anchors, and MDX-to-plain-text reduction for search chunks. No file IO.

const TOC_EXCLUDE_MARKER = /\{\/\*\s*toc:exclude\s*\*\/\}/i
const MDX_COMMENT = /\{\/\*[\s\S]*?\*\/\}/g

export type Heading = {
  level: number
  text: string        // plain heading text (what rehype-slug slugs)
  id: string
  tocExcluded: boolean
  ignored: boolean    // inside an <LLMIgnore> block: rendered on the site, absent from LLM text
  line: number        // 0-based line in the scanned source
}

// Split source into lines tagged with whether each is inside a fenced code block.
// Fence markers themselves count as code.
export function tagFences(source: string): { line: string; inFence: boolean }[] {
  const out: { line: string; inFence: boolean }[] = []
  let fence: { char: string; len: number } | null = null
  for (const line of source.split("\n")) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fence) {
      out.push({ line, inFence: true })
      if (m && m[1][0] === fence.char && m[1].length >= fence.len && line.trim() === m[1]) fence = null
    } else if (m) {
      fence = { char: m[1][0], len: m[1].length }
      out.push({ line, inFence: true })
    } else {
      out.push({ line, inFence: false })
    }
  }
  return out
}

export function plainHeadingText(raw: string): string {
  return raw
    .replace(MDX_COMMENT, "")
    .replace(/\s+#+\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/(^|\s)_(.+?)_(?=\s|$)/g, "$1$2")
    .trim()
}

// Every markdown heading in document order, slugged with a single GithubSlugger
// the way rehype-slug does (every heading, any level, duplicates get -1, -2 ...).
// Headings inside code fences are not headings. `source` must be the full
// partial-resolved text, including <LLMIgnore> blocks, because those render on
// the site and take part in duplicate numbering.
export function scanHeadings(source: string): Heading[] {
  const slugger = new GithubSlugger()
  const headings: Heading[] = []
  let ignored = false
  const lines = tagFences(source)
  for (let i = 0; i < lines.length; i++) {
    const { line, inFence } = lines[i]
    if (inFence) continue
    if (/<LLMIgnore>/.test(line)) ignored = true
    const m = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/)
    if (m) {
      const text = plainHeadingText(m[2])
      headings.push({
        level: m[1].length,
        text,
        id: slugger.slug(text),
        tocExcluded: TOC_EXCLUDE_MARKER.test(m[2]),
        ignored,
        line: i,
      })
    }
    if (/<\/LLMIgnore>/.test(line)) ignored = false
  }
  return headings
}

export type RawSection = {
  id: string
  level: number
  headingPath: string[]
  markdown: string
}

// Split LLM text (partials resolved, <LLMIgnore> stripped) into heading
// sections. `headings` come from scanHeadings over the full source; the ones
// flagged `ignored` are absent from `llmText`, so the rest line up with the
// headings found here in order.
export function splitSections(llmText: string, headings: Heading[]): RawSection[] {
  const visible = headings.filter((h) => !h.ignored)
  const lines = tagFences(llmText)
  const sections: RawSection[] = []
  let current: { id: string; level: number; headingPath: string[]; lines: string[] } = {
    id: "", level: 0, headingPath: [], lines: [],
  }
  let path: string[] = []
  let next = 0

  const flush = () => {
    const markdown = current.lines.join("\n").trim()
    if (markdown) sections.push({ id: current.id, level: current.level, headingPath: current.headingPath, markdown })
  }

  for (const { line, inFence } of lines) {
    const m = !inFence && line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/)
    if (m) {
      const h = visible[next++]
      if (!h || h.level !== m[1].length) {
        throw new Error(`Heading mismatch while sectioning: expected "${h?.text}" (h${h?.level}), found "${m[2]}" (h${m[1].length})`)
      }
      flush()
      path = [...path.slice(0, h.level - 1), h.text]
      current = { id: h.id, level: h.level, headingPath: [...path], lines: [line] }
    } else {
      current.lines.push(line)
    }
  }
  flush()
  return sections
}

const PLAIN_TAGS = ["Steps", "Tabs", "Tooltip", "LLMOnly", "LLMIgnore", "Details", "Callout", "Step", "Tab"]

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(\\d+)\\s*\\})`))
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined
}

function reduceOutsideCode(text: string): string {
  let t = text.replace(MDX_COMMENT, "")
  t = t.replace(/^(?:import|export)\s.+$/gm, "")
  // MkDocs-style tabs: `=== "Label"` opens a tab, bare `===` closes the group.
  t = t.replace(/^[ \t]*===[ \t]+["'](.+?)["'][ \t]*$/gm, "**$1**")
  t = t.replace(/^[ \t]*===[ \t]*$/gm, "")
  t = t.replace(/<Partial\b[^>]*\/>/g, "")
  t = t.replace(/<Details\b[^>]*>/g, (tag) => {
    const summary = attr(tag, "summary")
    return summary ? `**${summary}**` : ""
  })
  t = t.replace(/<Step\b[^>]*>/g, (tag) => {
    const n = attr(tag, "n")
    const title = attr(tag, "title")
    return `Step${n ? ` ${n}` : ""}${title ? `: ${title}` : ""}`
  })
  t = t.replace(/<Tab\b[^>]*>/g, (tag) => {
    const label = attr(tag, "label")
    return label ? `**${label}**` : ""
  })
  t = t.replace(/<Callout\b[^>]*>/g, (tag) => {
    const type = attr(tag, "type") ?? "note"
    const title = attr(tag, "title")
    const label = type.charAt(0).toUpperCase() + type.slice(1)
    return title ? `${label}: ${title}.` : `${label}:`
  })
  // Tooltip text carries a definition worth keeping next to the term it explains.
  t = t.replace(/<Tooltip\b([^>]*)>([\s\S]*?)<\/Tooltip>/g, (_m, props: string, inner: string) => {
    const def = attr(props, "text")
    return def ? `${inner} (${def})` : inner
  })
  const closing = new RegExp(`</(?:${PLAIN_TAGS.join("|")})>`, "g")
  t = t.replace(closing, "")
  const bareOpen = new RegExp(`<(?:Steps|Tabs|LLMOnly|LLMIgnore)\\s*>`, "g")
  t = t.replace(bareOpen, "")
  return t.replace(/\n{3,}/g, "\n\n")
}

// Reduce MDX to text a search engine and an excerpt can use. Fenced code is left
// untouched (identifiers and error strings in it must stay searchable verbatim);
// only the site's own component tags are removed, so placeholders such as
// <YOUR_APP> in prose survive.
export function reduceMdx(markdown: string): string {
  const out: string[] = []
  let buffer: string[] = []
  const flush = () => {
    if (buffer.length) out.push(reduceOutsideCode(buffer.join("\n")))
    buffer = []
  }
  let wasFence = false
  for (const { line, inFence } of tagFences(markdown)) {
    if (inFence !== wasFence) flush()
    wasFence = inFence
    if (inFence) out.push(line)
    else buffer.push(line)
  }
  flush()
  return out.join("\n").trim()
}

const CHUNK_TOKENS = 500
const OVERLAP_TOKENS = 80

// Split text into pieces of about CHUNK_TOKENS, overlapping by OVERLAP_TOKENS,
// breaking on line boundaries. Text at or under the limit comes back whole.
export function splitByTokens(text: string, chunkSize = CHUNK_TOKENS, overlap = OVERLAP_TOKENS): string[] {
  if (estimateTokens(text) <= chunkSize) return [text]
  const lines = text.split("\n")
  const parts: string[] = []
  let buffer: string[] = []
  for (const line of lines) {
    if (buffer.length > 0 && estimateTokens([...buffer, line].join("\n")) > chunkSize) {
      parts.push(buffer.join("\n").trim())
      const tail: string[] = []
      let tokens = 0
      for (let i = buffer.length - 1; i >= 0; i--) {
        const t = estimateTokens(buffer[i])
        if (tokens + t > overlap && tail.length > 0) break
        tail.unshift(buffer[i])
        tokens += t
      }
      buffer = [...tail, line]
    } else {
      buffer.push(line)
    }
  }
  if (buffer.length) parts.push(buffer.join("\n").trim())
  return parts.filter(Boolean)
}
