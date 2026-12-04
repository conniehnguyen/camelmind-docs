import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import { urlFor } from "@/lib/docs-index/access"
import { absolutizeLinks, assemble, findAccessibleDoc, sectionsFor } from "@/lib/docs-index/retrieve"
import { invalidArgument, notFoundOrUnavailable } from "../errors"
import { describeIssue, runTool, type ToolContext } from "./context"

const DEFAULT_MAX_CHARS = 30000

export const fetchInputShape = {
  id: z.string().describe("An id from search (e.g. latest:guides/auth-rbac#roles), or a page URL on this site. An id or URL ending in #section reads just that section and the subsections under it."),
  max_chars: z.number().nullish().describe("Cap on returned text (default 30000). Longer pages are cut at a section boundary; metadata.remaining_sections says what is left."),
}

function strictArgs(maxDocChars: number) {
  return z.object({
    id: z.string().trim().min(1, "must not be empty").max(2000, "must be at most 2000 characters"),
    max_chars: z.number().int("must be a whole number").min(1000, "must be at least 1000").max(maxDocChars, `must be at most ${maxDocChars}`).nullish(),
  })
}

// `id` is either "<docId>[#section]" from search or a URL. Doc ids never contain
// "://" or start with "/", which is how the two are told apart.
function toRef(id: string): { documentId?: string; url?: string; section?: string } {
  if (/^https?:\/\//i.test(id) || id.startsWith("/")) return { url: id }
  const at = id.indexOf("#")
  return at === -1 ? { documentId: id } : { documentId: id.slice(0, at), section: id.slice(at + 1) || undefined }
}

// The result is JSON in one text block: `{ id, title, text, url, metadata }`, the
// shape ChatGPT expects from a tool named `fetch`.
export function fetchTool(rawArgs: unknown, ctx: ToolContext): Promise<CallToolResult> {
  return runTool("fetch", ctx, () => {
    const parsed = strictArgs(ctx.settings.maxDocChars).safeParse(rawArgs)
    if (!parsed.success) return invalidArgument(describeIssue(parsed.error))
    const args = parsed.data
    const ref = toRef(args.id)

    ctx.log.requestedDocId = args.id
    const found = findAccessibleDoc(ctx.getIndex(), ctx.roles, ref, ctx.baseUrl)
    // Unknown, excluded and inaccessible all end here, with the same response.
    if (!found) return notFoundOrUnavailable()
    const { doc } = found

    const sectionId = ref.section ?? found.section
    const sections = sectionsFor(doc, sectionId)
    if (!sections) {
      const available = doc.outline.map((o) => o.id).join(", ")
      return invalidArgument(`unknown section "${sectionId}"${available ? `. Available sections: ${available}` : ""}`)
    }

    const url = urlFor(doc, ctx.roles, ctx.baseUrl, sectionId || undefined)!
    const { content, truncated, remainingSections } = assemble(sections, args.max_chars ?? Math.min(DEFAULT_MAX_CHARS, ctx.settings.maxDocChars))
    const text = absolutizeLinks(content, ctx.baseUrl, url)

    ctx.log.version = doc.version
    ctx.log.resultCount = 1
    ctx.log.resultDocIds = [doc.docId]

    const body = {
      id: sectionId ? `${doc.docId}#${sectionId}` : doc.docId,
      title: doc.title,
      text,
      url,
      metadata: {
        version: doc.version,
        ...(doc.beta ? { beta: true } : {}),
        ...(doc.lastUpdated ? { last_updated: doc.lastUpdated } : {}),
        outline: doc.outline,
        truncated,
        ...(truncated ? { remaining_sections: remainingSections } : {}),
      },
    }
    return { content: [{ type: "text", text: JSON.stringify(body) }] }
  })
}
