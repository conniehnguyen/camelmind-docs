/**
 * Build the search index the MCP server reads: generated/docs-index.json.
 *
 * One document per (version, MDX file) across every version in versions.yml,
 * split into heading sections and search chunks. The build fails if a nav entry
 * points at a missing or unparseable file, or if ai.mcp is configured in a way
 * that can't run safely, so a broken index can never deploy.
 *
 * Does nothing (and removes a stale index) when the MCP server is disabled.
 *
 * Usage: npx tsx scripts/build-docs-index.ts
 */

import fs from "fs"
import path from "path"
import { buildSiteIndex } from "../lib/docs-index/site"
import { DOCS_INDEX_PATH } from "../lib/docs-index/load"
import { mcpConfigProblems, mcpSettings } from "../lib/mcp/config"

function main() {
  const out = path.join(process.cwd(), DOCS_INDEX_PATH)
  const settings = mcpSettings()

  if (!settings.enabled) {
    fs.rmSync(out, { force: true })
    console.log("docs index: MCP server disabled (ai.mcp.enabled), skipped")
    return
  }

  const problems = mcpConfigProblems()
  if (problems.length > 0) {
    for (const p of problems) console.error(`docs index: ${p}`)
    process.exit(1)
  }

  const index = buildSiteIndex(settings.mode)

  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(index))

  const perVersion: Record<string, number> = {}
  for (const d of index.docs) perVersion[d.version] = (perVersion[d.version] ?? 0) + 1
  const kb = Math.round(fs.statSync(out).size / 1024)
  console.log(
    `docs index (${index.mode}): ${index.docs.length} docs (${Object.entries(perVersion).map(([v, n]) => `${v}: ${n}`).join(", ")}), ` +
      `${index.chunks.length} chunks, ${kb} KB -> ${DOCS_INDEX_PATH}`,
  )
}

main()
