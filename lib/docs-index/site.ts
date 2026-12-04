import fs from "fs"
import path from "path"
import matter from "gray-matter"
import { loadVersions, getNavForVersion } from "@/lib/versions"
import { processForLLM, matterOptions, type FrontMatter } from "@/lib/mdx"
import { resolvePartials } from "@/lib/partials"
import { buildDocsIndex } from "./build"
import type { DocsIndex, IndexMode } from "./types"

// The docs index for this site's real content: every version in versions.yml,
// pages read from disk. Shared by the build script and the MCP check.
export function buildSiteIndex(mode: IndexMode): DocsIndex {
  const { versions } = loadVersions()
  return buildDocsIndex({
    mode,
    versions: versions.map((v) => ({ id: v.id, label: v.label, stable: v.stable })),
    navFor: (id) => getNavForVersion(id),
    loadFile: (file) => {
      const raw = fs.readFileSync(path.join(process.cwd(), file), "utf-8")
      const { data, content } = matter(raw, matterOptions)
      const frontmatter = data as FrontMatter
      return {
        title: frontmatter.title,
        description: frontmatter.description,
        mcp: frontmatter.mcp,
        resolvedSource: resolvePartials(content),
        lastUpdated: frontmatter.last_updated ? String(frontmatter.last_updated).slice(0, 10) : undefined,
      }
    },
    toLlmText: processForLLM,
  })
}
