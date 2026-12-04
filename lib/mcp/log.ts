import { randomUUID } from "crypto"
import type { McpLogQueries } from "@/lib/config-types"
import type { AuthFailureReason } from "./auth"

// One JSON line per request on stdout, picked up by whatever collects
// the container's logs. Never logged: the Authorization header
// or any token, email, name, or document content. Query text only when
// ai.mcp.logQueries allows it.

const QUERY_LOG_MAX_CHARS = 200

export function newRequestId(): string {
  return randomUUID()
}

// Filled in by tools while a request runs; read once when the request ends.
export type RequestLog = {
  tool?: string
  outcome?: "ok" | "error" | "rate_limited"
  errorCode?: string
  errorDetail?: string
  version?: string
  resultCount?: number
  resultDocIds?: string[]
  requestedDocId?: string
  query?: string
}

export type RequestContext = {
  requestId: string
  startedAt: number
  method?: string
  user?: string
  roles?: string[]
  mode?: string
}

export function queryForLog(mode: McpLogQueries, query: string | undefined, resultCount: number | undefined): string | undefined {
  if (!query) return undefined
  if (mode === "all" || (mode === "zero_results" && resultCount === 0)) return query.slice(0, QUERY_LOG_MAX_CHARS)
  return undefined
}

function base(event: string, ctx: RequestContext) {
  return {
    ts: new Date().toISOString(),
    request_id: ctx.requestId,
    event,
    latency_ms: Math.round(performance.now() - ctx.startedAt),
  }
}

function prune<T extends Record<string, unknown>>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined)) as T
}

export function requestRecord(ctx: RequestContext, log: RequestLog, mode: McpLogQueries) {
  const failed = log.outcome === "error"
  return prune({
    ...base(failed && log.errorCode === "INTERNAL" ? "mcp.error" : "mcp.request", ctx),
    method: ctx.method,
    mode: ctx.mode,
    user: ctx.user,
    roles: ctx.roles,
    tool: log.tool,
    outcome: log.outcome,
    error_code: log.errorCode,
    error_detail: log.errorDetail?.slice(0, 300),
    version: log.version,
    result_count: log.resultCount,
    zero_result: log.resultCount === undefined ? undefined : log.resultCount === 0,
    result_doc_ids: log.resultDocIds,
    requested_doc_id: log.requestedDocId?.slice(0, 200),
    query: queryForLog(mode, log.query, log.resultCount),
  })
}

export function authFailedRecord(ctx: RequestContext, reason: AuthFailureReason, status: number) {
  return prune({ ...base("mcp.auth_failed", ctx), method: ctx.method, auth_failure_reason: reason, status })
}

export function hookErrorRecord(ctx: RequestContext, tool: string, err: unknown) {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return prune({ ...base("mcp.hook_error", ctx), tool, user: ctx.user, error_detail: detail.slice(0, 300) })
}

export function failureRecord(ctx: RequestContext, err: unknown) {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return prune({ ...base("mcp.error", ctx), method: ctx.method, user: ctx.user, error_code: "INTERNAL", error_detail: detail.slice(0, 300) })
}

export function emit(record: Record<string, unknown>): void {
  console.log(JSON.stringify(record))
}
