import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import { searchDocs } from "@/lib/docs-index/search"
import { invalidArgument } from "../errors"
import { describeIssue, runTool, type ToolContext } from "./context"

const DEFAULT_LIMIT = 5

// What clients see in tools/list. Deliberately loose (no range): the SDK answers
// a schema violation with a protocol error, and we want our own coded,
// recoverable INVALID_ARGUMENT instead. The real rules are in `strictArgs`.
export const searchInputShape = {
  query: z.string().describe("What to look for: a question, keywords, an exact config name or error message. Put exact phrases in double quotes."),
  version: z.string().nullish().describe("Documentation version to search. Pass it on every call once you know which version the user runs."),
  limit: z.number().nullish().describe("Maximum results, 1 to 10 (default 5)."),
}

function strictArgs(versions: string[], maxResults: number) {
  return z.object({
    query: z.string().trim().min(2, "must be at least 2 characters").max(500, "must be at most 500 characters"),
    version: z
      .string()
      .nullish()
      .refine((v) => v == null || versions.includes(v), { message: `must be one of: ${versions.join(", ")}` }),
    limit: z.number().int("must be a whole number").min(1, "must be at least 1").max(maxResults, `must be at most ${maxResults}`).nullish(),
  })
}

// The result is JSON in one text block: `{ results: [{ id, title, url, ... }] }`.
// That is the shape ChatGPT's connectors and deep research expect from a tool
// named `search`, and any other client can read it as plain text. `id` is what
// `fetch` takes.
export function searchTool(rawArgs: unknown, ctx: ToolContext): Promise<CallToolResult> {
  return runTool("search", ctx, () => {
    const index = ctx.getIndex()
    const versions = [...new Set(index.docs.map((d) => d.version))]
    const parsed = strictArgs(versions, ctx.settings.maxResults).safeParse(rawArgs)
    if (!parsed.success) return invalidArgument(describeIssue(parsed.error))
    const args = parsed.data

    const { hits, versionNote } = searchDocs(
      index,
      ctx.roles,
      {
        query: args.query,
        version: args.version ?? undefined,
        limit: args.limit ?? Math.min(DEFAULT_LIMIT, ctx.settings.maxResults),
      },
      ctx.baseUrl,
    )

    ctx.log.query = args.query
    ctx.log.version = args.version ?? undefined
    ctx.log.resultCount = hits.length
    ctx.log.resultDocIds = [...new Set(hits.map((h) => h.docId))]

    const body = {
      results: hits.map((h) => ({
        id: h.sectionId ? `${h.docId}#${h.sectionId}` : h.docId,
        title: h.heading && h.heading !== h.title ? `${h.title} › ${h.heading}` : h.title,
        url: h.url,
        excerpt: h.excerpt,
        version: h.version,
        ...(h.beta ? { beta: true } : {}),
      })),
      ...(versionNote ? { note: versionNote } : {}),
      ...(hits.length === 0 ? { note: "No results. Try different terms, or remove the version filter." } : {}),
    }
    return { content: [{ type: "text", text: JSON.stringify(body) }] }
  })
}
