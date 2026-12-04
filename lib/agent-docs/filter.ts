import type { Finding, Status } from "./checks"

export type ReportFinding = Finding & { scope: "site" | "page"; file?: string; slugs?: string[]; public?: boolean }
export type ReportPage = { file: string; public: boolean }

export type Filters = {
  files: string[]            // substring or glob (`*`) matched against the repo-relative path
  checks: string[]           // check ids
  level: Status              // minimum severity to keep: info < warn < fail
  publicOnly: boolean
  changed: Set<string> | null // repo-relative paths; null = no changed-files filter
}

const RANK: Record<Status, number> = { info: 0, warn: 1, fail: 2 }

export function matchesFile(file: string, patterns: string[]): boolean {
  return patterns.some((p) => {
    if (!p.includes("*")) return file.includes(p)
    const re = new RegExp(p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"))
    return re.test(file)
  })
}

// True when the filters narrow by page, which makes site-wide findings (llms.txt, proxy) irrelevant.
export function narrowsByPage(f: Filters): boolean {
  return f.files.length > 0 || f.publicOnly || f.changed !== null
}

export function pageMatches(page: ReportPage, f: Filters): boolean {
  if (f.files.length > 0 && !matchesFile(page.file, f.files)) return false
  if (f.publicOnly && !page.public) return false
  if (f.changed && !f.changed.has(page.file)) return false
  return true
}

export function filterFindings(findings: ReportFinding[], pages: ReportPage[], f: Filters): ReportFinding[] {
  const keep = new Set(pages.filter((p) => pageMatches(p, f)).map((p) => p.file))
  const byPage = narrowsByPage(f)
  return findings.filter((x) => {
    if (RANK[x.status] < RANK[f.level]) return false
    if (f.checks.length > 0 && !f.checks.includes(x.checkId)) return false
    if (x.scope === "site") return !byPage
    return keep.has(x.file!)
  })
}
