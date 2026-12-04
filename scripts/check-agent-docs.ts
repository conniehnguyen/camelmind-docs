/**
 * check-agent-docs — checks that the docs stay friendly to AI agents, per the
 * Agent-Friendly Documentation Spec (https://agentdocsspec.com, v0.6.0), and
 * writes a JSON report with a how-to-fix instruction for every finding.
 *
 * Works offline from nav/*.yml, content/**.mdx, camelmind.config.ts and proxy.ts — no
 * server or login needed, so a writer can run it any time.
 *
 * Usage: npm run check:agent-docs [-- options]   (runs with npx tsx; no server needed)
 *   --out <file>      report path (default: reports/agent-docs-report.json)
 *   --version <id>    only check one version from versions.yml (e.g. v2.0)
 *   --strict          exit 1 on warnings as well as failures
 *   --quiet           don't print the terminal summary
 *
 * Narrowing the results (all combine; the report, summary and exit code reflect the filtered set):
 *   --file <path>     only pages whose path contains <path>; `*` globs allowed; repeatable
 *   --check <id>      only this check (see --list-checks); repeatable
 *   --level <l>       minimum severity to keep: fail | warn | info (default info)
 *   --public-only     only pages agents can read without logging in
 *   --changed [base]  only pages changed vs <base> (default main), plus uncommitted/untracked
 *                     files; a changed partial counts for every page that includes it
 *   --list            print each finding with its fix in the terminal, grouped by page
 *   --list-checks     print all check ids and exit
 *
 * Excluding files (skipped entirely: not checked, not reported):
 *   --exclude <path>  skip pages whose path contains <path> (`*` globs allowed); repeatable; one run only
 *   --ignore <path>   add <path> to .agent-docs-ignore so it's skipped every run, then exit
 *                       (add --reason "why" to record why next to it)
 *   --unignore <path> remove <path> from .agent-docs-ignore, then exit
 *   --list-ignored    print what .agent-docs-ignore currently excludes, then exit
 *   .agent-docs-ignore holds one pattern per line; `#` starts a comment. Commit it so the team shares it.
 *
 * Exit codes:
 *   0 — no failures (warnings don't fail unless --strict)
 *   1 — at least one failure
 *   2 — the checker itself couldn't run (bad nav/yml, unreadable file)
 *
 * Reuses lib/ai-view.ts for the chunk-safety heuristics and the same
 * processForLLM() text that /api/llms serves, so what's checked is what agents read.
 */

import fs from "fs"
import path from "path"
import { execFileSync } from "child_process"
import yaml from "js-yaml"
import matter from "gray-matter"
import { matterOptions, processForLLM } from "../lib/mdx"
import { getConfig, isPrivateSite } from "../lib/config"
import { resolvePartials } from "../lib/partials"
import { analyzeAiFriendliness } from "../lib/ai-view"
import { buildLlmsTxtBody } from "../lib/llms-txt"
import { loadNav, getSlugsFromConfig, flattenChildren, type NavConfig, type NavEntry, type NavGroup } from "../lib/nav"
import {
  CHECKS, SPEC_URL, SPEC_VERSION,
  checkCodeFences, checkContentStart, checkFrontmatter, checkLinks, checkLlmsTxt, checkLlmsCoverage,
  checkMarkdownServing, checkPageSize, checkTabs,
  type Finding, type Status,
} from "../lib/agent-docs/checks"
import { filterFindings, matchesFile, pageMatches, type Filters } from "../lib/agent-docs/filter"

const ROOT = process.cwd()
const rel = (p: string) => path.relative(ROOT, p)

type Args = {
  out: string; version?: string; strict: boolean; quiet: boolean
  list: boolean; listChecks: boolean
  exclude: string[]; ignore: string[]; unignore: string[]; listIgnored: boolean; reason: string
  files: string[]; checks: string[]; level: Status; publicOnly: boolean; changedBase: string | null
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    out: "reports/agent-docs-report.json", strict: false, quiet: false, list: false, listChecks: false,
    exclude: [], ignore: [], unignore: [], listIgnored: false, reason: "",
    files: [], checks: [], level: "info", publicOnly: false, changedBase: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--out") args.out = argv[++i]
    else if (a === "--version") args.version = argv[++i]
    else if (a === "--strict") args.strict = true
    else if (a === "--quiet") args.quiet = true
    else if (a === "--list") args.list = true
    else if (a === "--list-checks") args.listChecks = true
    else if (a === "--exclude") args.exclude.push(argv[++i])
    else if (a === "--ignore") args.ignore.push(argv[++i])
    else if (a === "--unignore") args.unignore.push(argv[++i])
    else if (a === "--list-ignored") args.listIgnored = true
    else if (a === "--reason") args.reason = argv[++i]
    else if (a === "--public-only") args.publicOnly = true
    else if (a === "--file") args.files.push(argv[++i])
    else if (a === "--check") args.checks.push(argv[++i])
    else if (a === "--level") {
      const l = argv[++i]
      if (l !== "fail" && l !== "warn" && l !== "info") throw new Error(`--level must be fail, warn or info (got "${l}")`)
      args.level = l
    } else if (a === "--changed") {
      args.changedBase = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "main"
    }
    else throw new Error(`Unknown option: ${a}`)
  }
  return args
}

const IGNORE_FILE = ".agent-docs-ignore"

function readIgnoreFile(): { pattern: string; line: string }[] {
  const full = path.join(ROOT, IGNORE_FILE)
  if (!fs.existsSync(full)) return []
  return fs.readFileSync(full, "utf-8").split("\n").flatMap((line) => {
    const pattern = line.replace(/\s+#.*$/, "").trim()
    return pattern && !pattern.startsWith("#") ? [{ pattern, line }] : []
  })
}

function manageIgnoreFile(args: Args): boolean {
  const full = path.join(ROOT, IGNORE_FILE)
  if (args.ignore.length > 0) {
    const have = new Set(readIgnoreFile().map((e) => e.pattern))
    const lines = args.ignore.filter((p) => !have.has(p)).map((p) => (args.reason ? `${p}  # ${args.reason}` : p))
    if (lines.length > 0) {
      const header = fs.existsSync(full) ? "" : "# Files the agent-docs checker skips (one path or glob per line). Add with: npm run check:agent-docs -- --ignore <path>\n"
      const existing = fs.existsSync(full) ? fs.readFileSync(full, "utf-8") : ""
      fs.writeFileSync(full, header + existing + (existing && !existing.endsWith("\n") ? "\n" : "") + lines.join("\n") + "\n")
    }
    args.ignore.forEach((p) => console.log(have.has(p) ? `Already ignored: ${p}` : `Ignoring: ${p}  (saved in ${IGNORE_FILE})`))
  }
  if (args.unignore.length > 0) {
    const entries = readIgnoreFile()
    const drop = new Set(args.unignore)
    const gone = entries.filter((e) => drop.has(e.pattern)).map((e) => e.line)
    if (gone.length > 0) {
      fs.writeFileSync(full, fs.readFileSync(full, "utf-8").split("\n").filter((l) => !gone.includes(l)).join("\n"))
    }
    args.unignore.forEach((p) => console.log(drop.has(p) && entries.some((e) => e.pattern === p) ? `No longer ignoring: ${p}` : `Not in ${IGNORE_FILE}: ${p}`))
  }
  if (args.listIgnored) {
    const entries = readIgnoreFile()
    if (entries.length === 0) console.log(`Nothing is ignored (${IGNORE_FILE} is empty or missing).`)
    for (const e of entries) console.log(e.line.trim())
  }
  return args.ignore.length > 0 || args.unignore.length > 0 || args.listIgnored
}

function git(args: string[]): string[] {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).split("\n").filter(Boolean)
}

// Files changed on this branch since it left <base>, plus uncommitted and untracked files.
function changedFiles(base: string): Set<string> {
  const out = new Set<string>()
  try {
    git(["diff", "--name-only", `${base}...HEAD`]).forEach((f) => out.add(f))
  } catch {
    throw new Error(`Could not diff against "${base}". Pass a branch that exists, e.g. --changed origin/main.`)
  }
  git(["diff", "--name-only", "HEAD"]).forEach((f) => out.add(f))
  git(["ls-files", "--others", "--exclude-standard"]).forEach((f) => out.add(f))
  return out
}

type VersionDef = { id: string; nav: string }
type Entry = { slug: string; file: string; roles: string[]; version: string }

function collectEntries(nav: NavConfig, version: string): Entry[] {
  const out: Entry[] = []
  const add = (e: { slug: string; file?: string; roles?: string[] }) => {
    if (e.file) out.push({ slug: e.slug, file: e.file, roles: e.roles ?? [], version })
  }
  for (const item of nav.nav) {
    if ("dropdown" in item) {
      for (const e of (item as NavGroup).items ?? []) {
        add(e)
        for (const c of flattenChildren([...(e.section ?? []), ...(e.children ?? [])])) add(c)
      }
    } else {
      add(item as NavEntry)
    }
  }
  return out
}

function stripVersion(slug: string, id: string): string {
  return slug === `/${id}` ? "/" : slug.startsWith(`/${id}/`) ? slug.slice(id.length + 1) : slug
}

function worst(statuses: Status[]): Status | "pass" {
  return statuses.includes("fail") ? "fail" : statuses.includes("warn") ? "warn" : statuses.includes("info") ? "info" : "pass"
}

const AI_VIEW_FIX: Record<string, string> = {
  "long-paragraph": "Break the paragraph up with a heading, list or shorter paragraphs so each piece makes sense when retrieved alone.",
  "context-less-code": "Add a sentence between the heading and the code block saying what the code does and when to run it.",
  "context-less-table": "Add a sentence between the heading and the table saying what the table lists.",
  "weak-alt-text": "Write alt text that states what the image shows and why it matters, e.g. ![App Central showing a failed scan on the Findings tab](...).",
  "weak-heading-context": "Start the first sentence of the section with its subject (the product, feature or step name) instead of 'it/this/that'.",
  "positional-reference": "Replace 'above/below' with a link or the name of the section or step being referenced.",
  "opaque-jsx": "Make sure each tab or step names its own context (OS, cloud, product) so it makes sense once all tabs are concatenated.",
}

function printFindings(findings: { checkId: string; status: Status; message: string; howToFix: string; line?: number; file?: string }[]) {
  const groups = new Map<string, typeof findings>()
  for (const f of findings) groups.set(f.file ?? "(site-wide)", [...(groups.get(f.file ?? "(site-wide)") ?? []), f])
  for (const [file, fs_] of groups) {
    console.log(`\n${file}`)
    for (const f of fs_) {
      console.log(`  ${f.status.toUpperCase().padEnd(4)} ${f.checkId}${f.line ? ` (line ${f.line})` : ""}`)
      console.log(`       ${f.message}`)
      console.log(`       Fix: ${f.howToFix}`)
    }
  }
  console.log("")
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (manageIgnoreFile(args)) process.exit(0)
  if (args.listChecks) {
    for (const c of CHECKS) console.log(`${c.id.padEnd(32)} ${c.category.padEnd(26)} ${c.summary}`)
    process.exit(0)
  }
  const versionsYml = yaml.load(fs.readFileSync(path.join(ROOT, "versions.yml"), "utf-8")) as { versions: VersionDef[] }
  const versions = args.version ? versionsYml.versions.filter((v) => v.id === args.version) : versionsYml.versions
  if (versions.length === 0) throw new Error(`Version "${args.version}" not found in versions.yml`)

  // --- Nav entries and the set of slugs a link may point at ---------------------------------
  const entries: Entry[] = []
  const knownSlugs = new Set<string>(["/", "/llms.txt"])
  for (const v of versionsYml.versions) {
    const nav = yaml.load(fs.readFileSync(path.join(ROOT, v.nav), "utf-8")) as NavConfig
    for (const s of getSlugsFromConfig(nav)) {
      knownSlugs.add(s.replace(/\/$/, "") || "/")
      knownSlugs.add(stripVersion(s, v.id))
    }
    knownSlugs.add(`/${v.id}/llms.txt`)
    if (versions.some((x) => x.id === v.id)) entries.push(...collectEntries(nav, v.id))
  }
  // Top-level app/ routes (api-reference, home, login, ...) are real pages that aren't in the nav.
  const appRoutes = new Set<string>()
  const appDir = path.join(ROOT, "app")
  if (fs.existsSync(appDir)) {
    for (const d of fs.readdirSync(appDir, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith("[") || d.name.startsWith("(")) continue
      appRoutes.add(`/${d.name}`)
    }
  }
  const isKnownPath = (p: string) => {
    if (appRoutes.has("/" + p.split("/")[1])) return true
    if (knownSlugs.has(p) || knownSlugs.has(p.replace(/\.md$/, ""))) return true
    if (p.startsWith("/api/") || p.startsWith("/ai-view/")) return true
    return fs.existsSync(path.join(ROOT, "public", p))
  }

  const excludePatterns = [...readIgnoreFile().map((e) => e.pattern), ...args.exclude]
  const isExcluded = (file: string) => excludePatterns.length > 0 && matchesFile(file, excludePatterns)
  const excludedFiles: string[] = []

  // --- Group by file: one page may sit at several slugs / versions --------------------------
  const byFile = new Map<string, Entry[]>()
  for (const e of entries) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e])

  const findings: (Finding & { scope: "site" | "page"; file?: string; slugs?: string[]; public?: boolean })[] = []
  const partialRefs = new Map<string, string[]>()
  const pages: { file: string; slugs: string[]; versions: string[]; public: boolean; characters: number; worst: string }[] = []

  for (const [file, es] of byFile) {
    if (isExcluded(file)) { excludedFiles.push(file); continue }
    const slugs = [...new Set(es.map((e) => e.slug))]
    const isPublic = !isPrivateSite() && es.some((e) => e.roles.length === 0)
    const tag = (f: Finding) => findings.push({ ...f, scope: "page", file, slugs, public: isPublic })
    const pageFindings: Finding[] = []
    const record = (f: Finding) => { pageFindings.push(f); tag(f) }

    const full = path.join(ROOT, file)
    if (!fs.existsSync(full)) {
      record({
        checkId: "nav-file-exists", status: "fail",
        message: `Nav entry points at "${file}" but the file doesn't exist, so the page and its llms.txt entry are broken.`,
        howToFix: "Create the file, or fix the `file:` path on this entry in the nav yml.",
      })
      pages.push({ file, slugs, versions: [...new Set(es.map((e) => e.version))], public: isPublic, characters: 0, worst: "fail" })
      continue
    }

    const raw = fs.readFileSync(full, "utf-8")
    const { data, content } = matter(raw, matterOptions)
    partialRefs.set(file, [...content.matchAll(/<Partial\s+file=["']([^"']+)["']/g)].map((m) => `content/${m[1]}`))
    let resolved: string
    try {
      resolved = resolvePartials(content)
    } catch (err) {
      record({
        checkId: "nav-file-exists", status: "fail",
        message: `Could not resolve partials: ${(err as Error).message}`,
        howToFix: "Fix the <Partial file=\"...\" /> path (relative to content/), or remove the circular include.",
      })
      pages.push({ file, slugs, versions: [...new Set(es.map((e) => e.version))], public: isPublic, characters: 0, worst: "fail" })
      continue
    }
    const text = processForLLM(resolved)

    checkFrontmatter(data as { title?: unknown; description?: unknown }).forEach(record)
    checkPageSize(text).forEach(record)
    checkCodeFences(text).forEach(record)
    checkTabs(text).forEach(record)
    checkLinks(text, { isKnownPath }).forEach(record)
    checkContentStart(text).forEach(record)
    for (const issue of analyzeAiFriendliness(text)) {
      record({
        checkId: "agent-readability",
        status: issue.severity === "warning" ? "warn" : "info",
        line: issue.line,
        excerpt: issue.excerpt,
        message: `[${issue.category}] ${issue.message}`,
        howToFix: AI_VIEW_FIX[issue.category] ?? "Rewrite so the passage makes sense on its own.",
      })
    }

    pages.push({
      file, slugs, versions: [...new Set(es.map((e) => e.version))], public: isPublic,
      characters: text.length, worst: worst(pageFindings.map((f) => f.status)),
    })
  }

  // --- Site-level checks --------------------------------------------------------------------
  const config = getConfig()
  const privateSite = isPrivateSite()
  // Build llms.txt with the real generator, from the default nav, as the route does.
  const llmsBody = [
    buildLlmsTxtBody(loadNav(), { title: config.title, tagline: config.tagline, baseUrl: "https://docs.example.com" }),
    "",
    "## Versions",
    "",
    ...versionsYml.versions.map((v) => `- [${v.id}](https://docs.example.com/${v.id}/llms.txt)`),
  ].join("\n")
  const proxySource = fs.existsSync(path.join(ROOT, "proxy.ts")) ? fs.readFileSync(path.join(ROOT, "proxy.ts"), "utf-8") : ""
  const llmsRouteExists = fs.existsSync(path.join(ROOT, "app/api/llms/[...slug]/route.ts"))
  const missingFiles = entries.filter((e) => !fs.existsSync(path.join(ROOT, e.file))).map((e) => ({ slug: e.slug, file: e.file }))

  const siteFindings = [
    ...checkLlmsTxt({
      body: llmsBody,
      enabled: !!config.ai?.llmsTxt?.enabled,
      routeExists: fs.existsSync(path.join(ROOT, "app/llms.txt/route.ts")),
      directive: config.ai?.llmsTxt?.directive,
      missingFiles,
      mdUrlsServed: llmsRouteExists,
    }),
    ...checkMarkdownServing({ proxySource, llmsRouteExists }),
  ]
  // Coverage: default nav = first stable version with its prefix stripped, as loadNav() builds it.
  const defaultVersion = (versionsYml.versions as (VersionDef & { stable?: boolean })[]).find((v) => v.stable) ?? versionsYml.versions[0]
  const defaultNav = yaml.load(fs.readFileSync(path.join(ROOT, defaultVersion.nav), "utf-8")) as NavConfig
  const publicSlugs = collectEntries(defaultNav, defaultVersion.id)
    .filter((e) => !privateSite && e.roles.length === 0 && !isExcluded(e.file))
    .map((e) => stripVersion(e.slug, defaultVersion.id))
  const listedSlugs = [...llmsBody.matchAll(/^- \[[^\]]*\]\(https:\/\/docs\.example\.com([^)]*?)(?:\.md)?\)/gm)].map((m) => m[1])
  const navFiles = new Set<string>()
  for (const v of versionsYml.versions) {
    const nav = yaml.load(fs.readFileSync(path.join(ROOT, v.nav), "utf-8")) as NavConfig
    collectEntries(nav, v.id).forEach((e) => navFiles.add(e.file))
  }
  const orphanFiles: string[] = []
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name)
      if (d.isDirectory()) { if (d.name !== "_partials") walk(p) }
      else if (/\.mdx?$/.test(d.name) && !navFiles.has(rel(p)) && !isExcluded(rel(p))) orphanFiles.push(rel(p))
    }
  }
  walk(path.join(ROOT, "content"))
  siteFindings.push(...checkLlmsCoverage({ publicSlugs, listedSlugs, orphanFiles: orphanFiles.sort() }))

  for (const f of siteFindings) findings.push({ ...f, scope: "site" })

  // --- Filters ------------------------------------------------------------------------------
  let changed: Set<string> | null = null
  if (args.changedBase) {
    const raw = changedFiles(args.changedBase)
    changed = new Set(raw)
    for (const [file, refs] of partialRefs) if (refs.some((r) => raw.has(r))) changed.add(file)
  }
  const filters: Filters = { files: args.files, checks: args.checks, level: args.level, publicOnly: args.publicOnly, changed }
  const unfilteredCounts = { fail: 0, warn: 0, info: 0 }
  for (const f of findings) unfilteredCounts[f.status]++
  const allFindings = findings.splice(0, findings.length)
  findings.push(...filterFindings(allFindings, pages, filters))
  const shownPages = pages.filter((p) => pageMatches(p, filters))
  pages.splice(0, pages.length, ...shownPages)

  // --- Report -------------------------------------------------------------------------------
  const order: Record<string, number> = { fail: 0, warn: 1, info: 2 }
  findings.sort((a, b) => order[a.status] - order[b.status] || a.checkId.localeCompare(b.checkId) || (a.file ?? "").localeCompare(b.file ?? "") || (a.line ?? 0) - (b.line ?? 0))

  const counts = { fail: 0, warn: 0, info: 0 }
  for (const f of findings) counts[f.status]++

  const checks = CHECKS.map((c) => {
    const mine = findings.filter((f) => f.checkId === c.id)
    const n = { fail: 0, warn: 0, info: 0 }
    mine.forEach((f) => n[f.status]++)
    // Which pages have this issue, so the check list is actionable without cross-referencing `findings`.
    const byFile = new Map<string, { file: string; status: Status; lines: number[]; count: number }>()
    for (const f of mine.filter((x) => x.file)) {
      const cur = byFile.get(f.file!) ?? { file: f.file!, status: f.status, lines: [], count: 0 }
      cur.count++
      if (f.line) cur.lines.push(f.line)
      if (f.status === "fail" || (f.status === "warn" && cur.status === "info")) cur.status = f.status
      byFile.set(f.file!, cur)
    }
    const siteWide = mine.filter((x) => !x.file).map((x) => ({ status: x.status, message: x.message, items: x.items }))
    return { ...c, specRef: `${SPEC_URL}${c.specRef}`, status: worst(mine.map((f) => f.status)), counts: n, affectedFiles: [...byFile.values()], siteWide }
  })

  const result = counts.fail > 0 ? "fail" : counts.warn > 0 ? "warn" : "pass"
  const report = {
    meta: {
      tool: "check-agent-docs",
      spec: { name: "Agent-Friendly Documentation Spec", version: SPEC_VERSION, url: SPEC_URL },
      generatedAt: new Date().toISOString(),
      versionsChecked: versions.map((v) => v.id),
      statusMeaning: { fail: "Agents will likely miss or mis-read content. Fix before release.", warn: "Degrades agent results. Fix when you can.", info: "Style suggestion." },
      lineNumbers: "Page findings' `line` refers to the markdown agents receive (partials inlined, <LLMIgnore> removed, frontmatter excluded), not the raw .mdx file. Use `excerpt` to locate it.",
      notChecked: "Live-site checks (redirect behavior, soft 404s, cache headers, bot protection, markdown/HTML parity) need a running site; run `npx afdocs check <url>` for those.",
    },
    excluded: { patterns: excludePatterns, ignoreFile: IGNORE_FILE, filesSkipped: excludedFiles.sort() },
    filters: { file: args.files, check: args.checks, level: args.level, publicOnly: args.publicOnly, changedSince: args.changedBase },
    summary: { result, pagesChecked: pages.length, publicPages: pages.filter((p) => p.public).length, counts, unfilteredCounts },
    checks,
    findings,
    pages: pages.sort((a, b) => b.characters - a.characters),
  }

  fs.mkdirSync(path.dirname(path.resolve(ROOT, args.out)), { recursive: true })
  fs.writeFileSync(path.resolve(ROOT, args.out), JSON.stringify(report, null, 2) + "\n")

  if (!args.quiet) {
    console.log(`Agent-docs check (spec ${SPEC_VERSION}): ${result.toUpperCase()}`)
    if (excludedFiles.length > 0) console.log(`  ${excludedFiles.length} page(s) excluded (${IGNORE_FILE} / --exclude)`)
    console.log(`  ${pages.length} pages, ${counts.fail} failures, ${counts.warn} warnings, ${counts.info} suggestions`)
    for (const c of checks.filter((c) => c.status !== "pass")) {
      console.log(`  - ${c.id}: ${c.counts.fail} fail, ${c.counts.warn} warn, ${c.counts.info} info`)
    }
    if (args.changedBase && pages.length === 0) console.log(`  No doc pages changed vs ${args.changedBase}, so nothing was checked.`)
    if (!args.list && findings.length > 0) console.log("  Add --list to see each finding with how to fix it.")
    console.log(`Report: ${rel(path.resolve(ROOT, args.out))}`)
  }

  if (args.list) printFindings(findings)

  process.exit(counts.fail > 0 || (args.strict && counts.warn > 0) ? 1 : 0)
}

try {
  main()
} catch (err) {
  console.error(`check-agent-docs could not run: ${(err as Error).message}`)
  process.exit(2)
}
