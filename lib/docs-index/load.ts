import fs from "fs"
import path from "path"
import { INDEX_SCHEMA_VERSION, type DocsIndex } from "./types"

export const DOCS_INDEX_PATH = path.join("generated", "docs-index.json")

export class IndexUnavailableError extends Error {
  constructor(reason: string) {
    super(`docs index unavailable: ${reason}`)
    this.name = "IndexUnavailableError"
  }
}

let cached: DocsIndex | null = null

// Reads the build-time index once per process. A missing, unreadable or
// wrong-version file throws, and callers answer INDEX_UNAVAILABLE: the server
// fails closed rather than serving from a partial index.
export function loadDocsIndex(): DocsIndex {
  if (cached) return cached
  let raw: string
  try {
    raw = fs.readFileSync(path.join(process.cwd(), DOCS_INDEX_PATH), "utf-8")
  } catch {
    throw new IndexUnavailableError("generated/docs-index.json not found")
  }
  let parsed: DocsIndex
  try {
    parsed = JSON.parse(raw) as DocsIndex
  } catch {
    throw new IndexUnavailableError("generated/docs-index.json is not valid JSON")
  }
  if (parsed.schemaVersion !== INDEX_SCHEMA_VERSION || !Array.isArray(parsed.docs) || !Array.isArray(parsed.chunks)) {
    throw new IndexUnavailableError(`unexpected schema (want v${INDEX_SCHEMA_VERSION})`)
  }
  cached = parsed
  return parsed
}

// Test hook: drop the cached index so the next load re-reads the file.
export function resetDocsIndexCache(): void {
  cached = null
}
