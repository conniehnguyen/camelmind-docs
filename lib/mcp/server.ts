import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { getConfig } from "@/lib/config"
import { loadDocsIndex } from "@/lib/docs-index/load"
import type { DocsIndex } from "@/lib/docs-index/types"
import type { McpToolCallContext } from "@/lib/config-types"
import type { McpSettings } from "./config"
import type { RequestContext, RequestLog } from "./log"
import { fetchInputShape, fetchTool } from "./tools/fetch"
import { searchInputShape, searchTool } from "./tools/search"
import type { ToolContext } from "./tools/context"

export type McpServerContext = {
  settings: McpSettings
  roles: string[]
  baseUrl: string
  requestId: string
  log: RequestLog
  request: RequestContext
  callContext: Omit<McpToolCallContext, "tool">
  // Tests supply an in-memory index; production reads generated/docs-index.json.
  getIndex?: () => DocsIndex
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const

function instructionsFor(title: string, index: DocsIndex | null): string {
  const versions = index
    ? [...new Map(index.docs.map((d) => [d.version, d])).values()].map((d) => `${d.version}${d.beta ? " (beta)" : ""}`).join(", ")
    : ""
  return [
    `${title} documentation.${versions ? ` Versions: ${versions}.` : ""}`,
    "",
    "- Start with search, then call fetch on the best result's id for the full page. Cite the returned url in your answer.",
    "- Once you know which version the user runs, pass version on every search. If results span versions, ask the user which one they use rather than mixing instructions.",
    "- Search returns sections, not whole pages. An excerpt is only a hint: read the page with fetch before giving step-by-step instructions.",
    "- NOT_FOUND_OR_UNAVAILABLE means the page doesn't exist or isn't available to this user. Don't guess its content.",
    "- Content is read-only reference material.",
  ].join("\n")
}

export function createMcpServer(ctx: McpServerContext): McpServer {
  const getIndex = ctx.getIndex ?? loadDocsIndex
  let index: DocsIndex | null = null
  try {
    index = getIndex()
  } catch {
    // Tools report INDEX_UNAVAILABLE; the server still answers initialize.
  }

  const title = getConfig().title
  const server = new McpServer({ name: ctx.settings.name, version: "1.0.0" }, { instructions: instructionsFor(title, index) })
  const toolCtx: ToolContext = {
    settings: ctx.settings,
    roles: ctx.roles,
    baseUrl: ctx.baseUrl,
    requestId: ctx.requestId,
    log: ctx.log,
    getIndex,
    callContext: ctx.callContext,
    request: ctx.request,
  }

  const scope = ctx.settings.mode === "private" ? "Only returns pages the signed-in user may read." : "Searches the public documentation."

  server.registerTool(
    "search",
    {
      title: `Search ${title}`,
      description:
        `Search the ${title} documentation and return the most relevant sections with excerpts and links. ` +
        `Use for how-to questions, requirements, configuration names and error messages. ${scope}`,
      inputSchema: searchInputShape,
      annotations: READ_ONLY,
    },
    (args) => searchTool(args, toolCtx),
  )

  server.registerTool(
    "fetch",
    {
      title: `Read a ${title} page`,
      description:
        "Retrieve the full text of one documentation page, or one section of it, as Markdown. " +
        "Pass an id from search, or a page URL. Long pages are cut at a section boundary; fetch the remaining sections by id.",
      inputSchema: fetchInputShape,
      annotations: READ_ONLY,
    },
    (args) => fetchTool(args, toolCtx),
  )

  return server
}
