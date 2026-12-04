import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import type { McpTool, McpToolCallContext } from "@/lib/config-types"
import type { DocsIndex } from "@/lib/docs-index/types"
import { IndexUnavailableError } from "@/lib/docs-index/load"
import type { McpSettings } from "../config"
import { errorOf, indexUnavailable, internalError, rateLimited } from "../errors"
import { emit, hookErrorRecord, type RequestContext, type RequestLog } from "../log"

export type ToolContext = {
  settings: McpSettings
  roles: string[]
  baseUrl: string
  requestId: string
  log: RequestLog
  getIndex: () => DocsIndex
  // What ai.mcp.beforeToolCall is given; built once per request.
  callContext: Omit<McpToolCallContext, "tool">
  request: RequestContext
}

// Runs ai.mcp.beforeToolCall, if the site set one. A hook that throws is logged
// and the call goes ahead: the hook only meters usage, access control is the
// index and role filter, and a limiter outage (Redis down) shouldn't take the
// docs offline. A site that wants fail-closed catches inside its hook and denies.
async function checkHook(tool: McpTool, ctx: ToolContext): Promise<CallToolResult | null> {
  const hook = ctx.settings.beforeToolCall
  if (!hook) return null
  try {
    const decision = await hook({ ...ctx.callContext, tool })
    if (decision && decision.allow === false) {
      ctx.log.outcome = "rate_limited"
      ctx.log.errorCode = "RATE_LIMITED"
      return rateLimited(decision.message, decision.retryAfterSeconds)
    }
  } catch (err) {
    emit(hookErrorRecord(ctx.request, tool, err))
  }
  return null
}

// Common wrapper: runs the call hook, records which tool ran and how it ended,
// and turns anything thrown into a coded error with no internals in the text. A
// missing or corrupt index fails closed (INDEX_UNAVAILABLE); details of anything
// else go to the log only.
export async function runTool(
  name: McpTool,
  ctx: ToolContext,
  fn: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  ctx.log.tool = name
  const denied = await checkHook(name, ctx)
  if (denied) return denied
  try {
    const result = await fn()
    if (result.isError) {
      ctx.log.outcome = "error"
      ctx.log.errorCode = errorOf(result)?.code
    } else {
      ctx.log.outcome = "ok"
    }
    return result
  } catch (err) {
    ctx.log.outcome = "error"
    if (err instanceof IndexUnavailableError) {
      ctx.log.errorCode = "INDEX_UNAVAILABLE"
      ctx.log.errorDetail = err.message
      return indexUnavailable()
    }
    ctx.log.errorCode = "INTERNAL"
    ctx.log.errorDetail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    return internalError(ctx.requestId)
  }
}

// First problem in a zod parse failure, as "field: reason".
export function describeIssue(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0]
  const field = issue.path.map(String).join(".")
  return field ? `${field}: ${issue.message}` : issue.message
}
