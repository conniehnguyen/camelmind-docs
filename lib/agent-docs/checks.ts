// Source-level checks derived from the Agent-Friendly Documentation Spec
// (https://github.com/agent-ecosystem/agent-docs-spec, v0.6.0). Every function here is pure:
// it takes text in and returns findings, so it can be unit-tested without touching disk.
// scripts/check-agent-docs.ts does the file loading and writes the JSON report.

export const SPEC_VERSION = "0.6.0"
export const SPEC_URL = "https://agentdocsspec.com/spec/web/"

export const SIZE_WARN = 50_000
export const SIZE_FAIL = 100_000

export type Status = "fail" | "warn" | "info"

export type Finding = {
  checkId: string
  status: Status
  message: string
  howToFix: string
  line?: number
  excerpt?: string
  items?: string[] // full list behind the message, e.g. every uncovered page
}

export type CheckDef = {
  id: string
  category: string
  title: string
  specRef: string
  // "spec" = defined by the agent-docs spec; "local" = house rule that supports a spec check.
  origin: "spec" | "local"
  summary: string
}

export const CHECKS: CheckDef[] = [
  { id: "llms-txt-exists", category: "Content Discoverability", origin: "spec", title: "llms.txt is published", specRef: "#llms-txt-exists", summary: "The site serves /llms.txt so agents can discover pages." },
  { id: "llms-txt-valid", category: "Content Discoverability", origin: "spec", title: "llms.txt structure", specRef: "#llms-txt-valid", summary: "llms.txt has an H1, a summary blockquote and heading-delimited link sections." },
  { id: "llms-txt-links-resolve", category: "Content Discoverability", origin: "spec", title: "llms.txt links resolve", specRef: "#llms-txt-links-resolve", summary: "Every page listed in llms.txt has a source file that exists." },
  { id: "llms-txt-size", category: "Content Discoverability", origin: "spec", title: "llms.txt size", specRef: "#llms-txt-size", summary: "llms.txt stays under 50,000 characters." },
  { id: "llms-txt-links-markdown", category: "Content Discoverability", origin: "spec", title: "llms.txt links to markdown", specRef: "#llms-txt-links-markdown", summary: "llms.txt links point at .md URLs, not HTML pages." },
  { id: "llms-txt-directive", category: "Content Discoverability", origin: "spec", title: "llms.txt directive on every page", specRef: "#llms-txt-directive-html", summary: "A pointer to /llms.txt appears near the top of each page agents read." },
  { id: "llms-txt-coverage", category: "Observability", origin: "spec", title: "llms.txt covers all public pages", specRef: "#llms-txt-coverage", summary: "Every public page is listed in llms.txt, and no content file is orphaned outside the nav." },
  { id: "markdown-url-support", category: "Markdown Availability", origin: "spec", title: ".md URLs", specRef: "#markdown-url-support", summary: "Appending .md to a page URL returns markdown." },
  { id: "content-negotiation", category: "Markdown Availability", origin: "spec", title: "Accept: text/markdown", specRef: "#content-negotiation", summary: "Requests with Accept: text/markdown get markdown from the normal page URL." },
  { id: "page-size-markdown", category: "Page Size", origin: "spec", title: "Page size", specRef: "#page-size-markdown", summary: "Each page's markdown stays under 50,000 characters." },
  { id: "content-start-position", category: "Page Size", origin: "spec", title: "Content starts early", specRef: "#content-start-position", summary: "Real prose starts in the first 10% of the page, not after long boilerplate." },
  { id: "tabbed-content-serialization", category: "Content Structure", origin: "spec", title: "Tabbed content size", specRef: "#tabbed-content-serialization", summary: "<Tabs> blocks serialize to every tab at once; keep them under 50,000 characters." },
  { id: "section-header-quality", category: "Content Structure", origin: "spec", title: "Header quality in tabs", specRef: "#section-header-quality", summary: "Headings inside tabs say what they cover, since all tabs are flattened for agents." },
  { id: "markdown-code-fence-validity", category: "Content Structure", origin: "spec", title: "Code fences are closed", specRef: "#markdown-code-fence-validity", summary: "Every code fence that opens also closes." },
  { id: "markdown-link-portability", category: "Content Structure", origin: "spec", title: "Link portability", specRef: "#markdown-link-portability", summary: "Links work when the page is read as a standalone .md file." },
  { id: "internal-link-resolves", category: "URL Stability", origin: "local", title: "Internal links resolve", specRef: "#markdown-link-portability", summary: "Root-relative links point at a page that exists in the nav." },
  { id: "nav-file-exists", category: "URL Stability", origin: "local", title: "Nav files exist", specRef: "#llms-txt-links-resolve", summary: "Every nav entry's file exists and its partials resolve." },
  { id: "frontmatter-title-description", category: "Content Discoverability", origin: "local", title: "Title and description", specRef: "#llms-txt-valid", summary: "Each page has a title and description; llms.txt uses them as the link text and summary." },
  { id: "agent-readability", category: "Content Structure", origin: "local", title: "Chunk-safe writing", specRef: "#content-start-position", summary: "Heuristics from the AI view: positional references, context-less code/tables, weak alt text, long paragraphs." },
]

const DIRECTIVE_ID = "llms-txt-directive"

// ---------------------------------------------------------------------------
// Markdown scanning helpers
// ---------------------------------------------------------------------------

type Fence = { open: number; marker: string; length: number }

// Returns line numbers (1-based) of fences that never close, plus a per-line "in code" mask
// so later checks don't treat code contents as prose or links.
export function scanFences(text: string): { unclosed: Fence[]; inCode: boolean[] } {
  const lines = text.split("\n")
  const inCode: boolean[] = new Array(lines.length).fill(false)
  let current: Fence | null = null
  lines.forEach((line, i) => {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/)
    if (current) {
      inCode[i] = true
      if (m && m[1][0] === current.marker && m[1].length >= current.length && m[2].trim() === "") {
        current = null
      }
    } else if (m) {
      // A backtick fence's info string can't contain backticks (that'd be inline code).
      if (m[1][0] === "`" && m[2].includes("`")) return
      current = { open: i + 1, marker: m[1][0], length: m[1].length }
      inCode[i] = true
    }
  })
  return { unclosed: current ? [current] : [], inCode }
}

export function checkCodeFences(text: string): Finding[] {
  return scanFences(text).unclosed.map((f) => ({
    checkId: "markdown-code-fence-validity",
    status: "fail" as const,
    line: f.open,
    message: `Code fence opened on line ${f.open} is never closed, so everything after it is read as code.`,
    howToFix: `Add a closing ${f.marker.repeat(f.length)} line after the code. If the fence is inside <Tab>/<Step>, close it before the closing tag.`,
  }))
}

export function checkPageSize(text: string): Finding[] {
  const n = text.length
  if (n <= SIZE_WARN) return []
  const status: Status = n > SIZE_FAIL ? "fail" : "warn"
  return [{
    checkId: "page-size-markdown",
    status,
    message: `Page is ${n.toLocaleString("en-US")} characters as markdown (${status === "fail" ? "limit" : "recommended max"} ${(status === "fail" ? SIZE_FAIL : SIZE_WARN).toLocaleString("en-US")}). Agents truncate long pages, so the end may never be read.`,
    howToFix: "Split the page into focused pages (one task or concept each) and link them from a short overview. Move large tables or generated listings to their own pages, or wrap human-only bulk in <LLMIgnore>.",
  }]
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

const GENERIC_HEADINGS = new Set([
  "overview", "example", "examples", "usage", "output", "result", "results", "steps", "details",
  "notes", "note", "prerequisites", "requirements", "configuration", "setup", "next steps",
  "summary", "introduction", "description", "options", "troubleshooting",
])

function tabBlocks(text: string): { body: string; startLine: number }[] {
  const blocks: { body: string; startLine: number }[] = []
  const re = /<Tabs\b[^>]*>([\s\S]*?)<\/Tabs>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    blocks.push({ body: m[0], startLine: text.slice(0, m.index).split("\n").length })
  }
  return blocks
}

export function checkTabs(text: string): Finding[] {
  const findings: Finding[] = []
  for (const { body, startLine } of tabBlocks(text)) {
    if (body.length > SIZE_WARN) {
      const status: Status = body.length > SIZE_FAIL ? "fail" : "warn"
      findings.push({
        checkId: "tabbed-content-serialization",
        status,
        line: startLine,
        message: `<Tabs> block is ${body.length.toLocaleString("en-US")} characters. Agents receive every tab concatenated, not just the selected one.`,
        howToFix: "Move each tab's content to its own page (for example one per OS or cloud) and link between them, or trim the tabs to the differences only.",
      })
    }
    const tabCount = (body.match(/<Tab\b/g) ?? []).length
    const headings = [...body.matchAll(/^#{2,6}\s+(.+?)\s*$/gm)].map((h) => h[1].replace(/[`*_]/g, "").trim().toLowerCase())
    if (tabCount < 2 || headings.length === 0) continue
    const generic = headings.filter((h) => GENERIC_HEADINGS.has(h)).length
    const ratio = generic / headings.length
    const repeated = new Set(headings).size < headings.length
    if (ratio > 0.25 || (repeated && generic > 0)) {
      findings.push({
        checkId: "section-header-quality",
        status: ratio > 0.5 || repeated ? "fail" : "warn",
        line: startLine,
        message: `${generic} of ${headings.length} headings inside this <Tabs> block are generic${repeated ? " and repeat across tabs" : ""} (e.g. "${headings.find((h) => GENERIC_HEADINGS.has(h))}"). Once tabs are flattened, an agent can't tell which tab a heading belongs to.`,
        howToFix: 'Put the tab variant in each heading, for example "Configure the proxy (macOS)" instead of "Configuration", or remove headings inside tabs and use bold lead-ins that name the variant.',
      })
    }
  }
  return findings
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

// Links to files rather than pages (screenshots, PDFs, attachments, media) aren't what these
// link checks are about: anything with a file extension other than a page extension is skipped.
const PAGE_EXT = /\.(mdx?|html?)$/i
export function isStaticAssetLink(target: string): boolean {
  const pathOnly = target.split(/[?#]/)[0]
  const ext = pathOnly.match(/\.([a-z0-9]{1,8})$/i)
  return !!ext && !PAGE_EXT.test(pathOnly)
}

export type LinkContext = {
  // Returns true when a root-relative path (query/hash stripped) is a known page or static asset.
  isKnownPath: (p: string) => boolean
}

export function checkLinks(text: string, ctx: LinkContext): Finding[] {
  const findings: Finding[] = []
  const { inCode } = scanFences(text)
  const lines = text.split("\n")
  const seenRelative = new Set<string>()

  lines.forEach((rawLine, i) => {
    if (inCode[i]) return
    // Drop inline code spans so `[x](y)` examples aren't flagged.
    const line = rawLine.replace(/`[^`]*`/g, "")
    const linkRe = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|\bhref=["']([^"']+)["']/g
    let m: RegExpExecArray | null
    while ((m = linkRe.exec(line)) !== null) {
      const target = (m[1] ?? m[2] ?? "").trim()
      if (!target || target.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue

      if (target.startsWith("//")) continue
      if (isStaticAssetLink(target)) continue
      if (target.startsWith("/")) {
        let pathOnly = target.split(/[?#]/)[0].replace(/\/$/, "") || "/"
        try { pathOnly = decodeURIComponent(pathOnly) } catch { /* keep as written */ }
        if (!ctx.isKnownPath(pathOnly)) {
          findings.push({
            checkId: "internal-link-resolves",
            status: "fail",
            line: i + 1,
            excerpt: target,
            message: `Link to "${target}" doesn't match any page in the nav or any file in public/. Agents following it get a 404.`,
            howToFix: "Fix the slug to match an entry in the nav yml for this version (slugs are case-sensitive), or add the page to the nav.",
          })
        }
        continue
      }
      // Path-relative: breaks as soon as the page is read from a different URL (e.g. the .md copy).
      const key = target
      if (seenRelative.has(key)) continue
      seenRelative.add(key)
      findings.push({
        checkId: "markdown-link-portability",
        status: "fail",
        line: i + 1,
        excerpt: target,
        message: `Path-relative link "${target}" resolves against whatever URL the page is read from, so it breaks in the .md copy and in agents that fetch from a different base.`,
        howToFix: "Link to the page's nav slug as an absolute path, for example /getting-started/overview, instead of a relative file path.",
      })
    }
  })
  return findings
}

// ---------------------------------------------------------------------------
// Content start position
// ---------------------------------------------------------------------------

// Fraction of the page that precedes the first real prose paragraph or heading. Leading
// imports, JSX blocks, or long tables before any prose push the useful part out of view.
export function checkContentStart(text: string): Finding[] {
  if (text.length < 2000) return []
  const { inCode } = scanFences(text)
  const lines = text.split("\n")
  let offset = 0
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    const isProse = t !== "" && !inCode[i] && !/^(import|export)\s/.test(t) && !t.startsWith("<") && !t.startsWith("|") && !t.startsWith("{/*") && !t.startsWith(">")
    if (isProse) break
    offset += lines[i].length + 1
  }
  const ratio = offset / text.length
  if (ratio <= 0.1) return []
  return [{
    checkId: "content-start-position",
    status: ratio > 0.5 ? "fail" : "warn",
    message: `Real content starts ${(ratio * 100).toFixed(0)}% of the way into the page; the first ${offset.toLocaleString("en-US")} characters are imports, components, tables or code.`,
    howToFix: "Open the page with a sentence or two saying what it covers, before any component, table or code block. Move long preambles below that summary.",
  }]
}

// ---------------------------------------------------------------------------
// Frontmatter
// ---------------------------------------------------------------------------

export function checkFrontmatter(fm: { title?: unknown; description?: unknown }): Finding[] {
  const findings: Finding[] = []
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "")
  if (!str(fm.title)) {
    findings.push({
      checkId: "frontmatter-title-description",
      status: "fail",
      message: "Page has no frontmatter title, so llms.txt lists it without a usable name.",
      howToFix: 'Add `title: "Page name"` to the frontmatter at the top of the file.',
    })
  }
  const d = str(fm.description)
  if (!d) {
    findings.push({
      checkId: "frontmatter-title-description",
      status: "warn",
      message: "Page has no frontmatter description; llms.txt falls back to repeating the title, which gives agents nothing to choose between pages with.",
      howToFix: 'Add `description: "One sentence on what the reader can do or learn here"` to the frontmatter. Aim for 50–160 characters.',
    })
  } else if (d.length < 30) {
    findings.push({
      checkId: "frontmatter-title-description",
      status: "info",
      message: `Description is only ${d.length} characters; agents use it to decide whether to open the page.`,
      howToFix: "Expand it to a full sentence describing the task or concept, with the product or feature name in it.",
    })
  }
  return findings
}

// ---------------------------------------------------------------------------
// llms.txt (site-level)
// ---------------------------------------------------------------------------

export function checkLlmsTxt(opts: {
  body: string
  enabled: boolean
  routeExists: boolean
  directive: string | undefined
  missingFiles: { slug: string; file: string }[]
  mdUrlsServed: boolean
}): Finding[] {
  const f: Finding[] = []
  const { body } = opts

  if (!opts.enabled || !opts.routeExists) {
    f.push({
      checkId: "llms-txt-exists",
      status: "fail",
      message: !opts.routeExists ? "No app/llms.txt route found." : "ai.llmsTxt.enabled is not true in camelmind.config.ts, so /llms.txt returns 404.",
      howToFix: "In camelmind.config.ts set `ai: { llmsTxt: { enabled: true } }`.",
    })
    return f
  }

  const hasH1 = /^# .+/m.test(body)
  const hasQuote = /^> .+/m.test(body)
  const links = [...body.matchAll(/^- \[([^\]]+)\]\(([^)]*)\)/gm)]
  const hasSection = /^## .+/m.test(body)
  if (links.length === 0) {
    f.push({ checkId: "llms-txt-valid", status: "fail", message: "llms.txt contains no parseable links.", howToFix: "Check that nav entries have `file` set and empty `roles`; only public pages are listed." })
  } else if (!hasH1 || !hasQuote || !hasSection) {
    const missing = [!hasH1 && "H1 title", !hasQuote && "summary blockquote", !hasSection && "## sections"].filter(Boolean).join(", ")
    f.push({
      checkId: "llms-txt-valid",
      status: "warn",
      message: `llms.txt is missing: ${missing}.`,
      howToFix: !hasQuote ? "Set `tagline` in camelmind.config.ts; it becomes the summary blockquote." : "Update lib/llms-txt.ts so the output has an H1, a > summary, and ## sections.",
    })
  }

  if (opts.missingFiles.length > 0) {
    const total = links.length + opts.missingFiles.length
    const resolved = links.length / total
    f.push({
      checkId: "llms-txt-links-resolve",
      status: resolved > 0.9 ? "warn" : "fail",
      message: `${opts.missingFiles.length} page(s) in the nav have a missing source file: ${opts.missingFiles.slice(0, 5).map((m) => m.file).join(", ")}${opts.missingFiles.length > 5 ? ", …" : ""}.`,
      howToFix: "Create the file or correct the `file:` path in the nav yml. See the nav-file-exists findings for the full list.",
    })
  }

  if (body.length > SIZE_WARN) {
    f.push({
      checkId: "llms-txt-size",
      status: body.length > SIZE_FAIL ? "fail" : "warn",
      message: `llms.txt is ${body.length.toLocaleString("en-US")} characters; agents may only read the first part.`,
      howToFix: "Serve a short top-level llms.txt that links to per-section or per-version llms.txt files (the per-version route already exists at /<version>/llms.txt), and keep each under 50,000 characters.",
    })
  }

  const pageLinks = links.filter((l) => !/llms\.txt$/.test(l[2]))
  if (pageLinks.length > 0 && !pageLinks.some((l) => l[2].endsWith(".md"))) {
    f.push({
      checkId: "llms-txt-links-markdown",
      status: opts.mdUrlsServed ? "warn" : "fail",
      message: `None of the ${pageLinks.length} page links in llms.txt end in .md. Agents following them fetch full HTML, which is larger and noisier than the markdown the site already serves.`,
      howToFix: "In lib/llms-txt.ts append `.md` to each page URL (`${baseUrl}${entry.slug}.md`).",
    })
  }

  if (!opts.directive || !opts.directive.includes("llms.txt")) {
    f.push({
      checkId: DIRECTIVE_ID,
      status: "warn",
      message: opts.directive ? "ai.llmsTxt.directive doesn't mention llms.txt, so agents landing on a page can't find the index." : "No ai.llmsTxt.directive configured; the code default is used on .md pages only.",
      howToFix: 'Set `ai.llmsTxt.directive` in camelmind.config.ts to e.g. "For a complete documentation index, see /llms.txt." Also render it in the HTML page (visually hidden is fine) — the spec checks HTML pages as well as .md.',
    })
  }
  return f
}

// Static checks that read proxy.ts / route files rather than running the server.
export function checkMarkdownServing(opts: { proxySource: string; llmsRouteExists: boolean }): Finding[] {
  const f: Finding[] = []
  const rewritesMd = /endsWith\(["']\.md["']\)/.test(opts.proxySource)
  if (!rewritesMd || !opts.llmsRouteExists) {
    f.push({
      checkId: "markdown-url-support",
      status: "fail",
      message: "No .md URL support found (expected a .md rewrite in proxy.ts and app/api/llms/[...slug]).",
      howToFix: "Rewrite /<slug>.md to /api/llms/<slug> in proxy.ts and serve the page's markdown from that route.",
    })
  }
  if (!/text\/markdown/i.test(opts.proxySource)) {
    f.push({
      checkId: "content-negotiation",
      status: "warn",
      message: "proxy.ts doesn't handle `Accept: text/markdown`, so agents that request the normal page URL with that header get HTML.",
      howToFix: "In proxy.ts, when a non-API page request has `Accept` containing text/markdown, rewrite it to /api/llms/<slug> (same as the .md rewrite) and return Content-Type: text/markdown; charset=utf-8 from that route. Add `Vary: Accept` to the HTML response.",
    })
  }
  return f
}

// Coverage: public pages in the nav that llms.txt doesn't list, and content files no nav entry
// references (so they never reach llms.txt or the sidebar). Thresholds follow the spec's 90%
// convention used by llms-txt-links-resolve: 100% passes, over 90% warns, 90% or less fails.
export function checkLlmsCoverage(opts: { publicSlugs: string[]; listedSlugs: string[]; orphanFiles: string[] }): Finding[] {
  const f: Finding[] = []
  const listed = new Set(opts.listedSlugs)
  const missing = [...new Set(opts.publicSlugs)].filter((s) => !listed.has(s))
  const total = new Set(opts.publicSlugs).size
  if (missing.length > 0) {
    const covered = (total - missing.length) / total
    f.push({
      checkId: "llms-txt-coverage",
      status: covered > 0.9 ? "warn" : "fail",
      message: `${missing.length} of ${total} public pages (${(covered * 100).toFixed(0)}% covered) are missing from llms.txt: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}.`,
      items: missing,
      howToFix: "Make sure each page has a `file:` and empty `roles:` in the default nav yml. If it does, lib/llms-txt.ts (getAllPublicEntries in lib/nav.ts) is skipping its position in the nav tree; fix it there.",
    })
  }
  if (opts.orphanFiles.length > 0) {
    f.push({
      checkId: "llms-txt-coverage",
      status: "warn",
      message: `${opts.orphanFiles.length} content file(s) aren't referenced by any nav entry, so agents can't discover them: ${opts.orphanFiles.slice(0, 5).join(", ")}${opts.orphanFiles.length > 5 ? ", …" : ""}.`,
      items: opts.orphanFiles,
      howToFix: "Add each file to a nav yml with a slug and `roles: []` if it should be public, or delete it. If it's reusable content, move it to content/_partials/.",
    })
  }
  return f
}
