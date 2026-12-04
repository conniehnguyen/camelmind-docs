import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import type { JWTVerifyGetKey } from "jose"
import { getConfig } from "@/lib/config"
import type { DocsIndex } from "@/lib/docs-index/types"
import { authenticate, authErrorResponse, McpAuthError, type McpIdentity } from "./auth"
import { clientIp } from "./client-ip"
import { mcpConfigProblems, mcpSettings, resourceUrl, siteUrl } from "./config"
import { authFailedRecord, emit, failureRecord, newRequestId, requestRecord, type RequestContext, type RequestLog } from "./log"
import { createMcpServer } from "./server"

// Shared by the route (app/mcp/route.ts). Stateless: a fresh server and transport
// per request, JSON responses, no session IDs, so any replica can answer any
// request.

let problemsLogged = false

// Enabled and valid. An invalid configuration answers 404 like a disabled server
// (and says why once in the log) instead of serving under the wrong rules.
export function mcpEnabled(): boolean {
  if (!mcpSettings().enabled) return false
  const problems = mcpConfigProblems()
  if (problems.length > 0) {
    if (!problemsLogged) {
      problemsLogged = true
      for (const p of problems) console.error(`[camelmind] MCP server disabled: ${p}`)
    }
    return false
  }
  return true
}

const MAX_BODY_BYTES = 1024 * 1024

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } })

// The JSON-RPC method of a request body, for the request log.
function methodOf(body: unknown): string | undefined {
  const first = Array.isArray(body) ? body[0] : body
  const m = (first as { method?: unknown } | undefined)?.method
  return typeof m === "string" ? m.slice(0, 64) : undefined
}

// `inject.keys` lets tests supply a local key set instead of the provider's;
// `inject.getIndex` lets them supply an in-memory docs index.
export async function handleMcpPost(
  request: Request,
  inject: { issuer?: string; keys?: JWTVerifyGetKey; getIndex?: () => DocsIndex } = {},
): Promise<Response> {
  if (!mcpEnabled()) return new Response(null, { status: 404 })

  const settings = mcpSettings()
  const rc: RequestContext = { requestId: newRequestId(), startedAt: performance.now(), mode: settings.mode }

  const declared = Number(request.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413)
  const raw = await request.clone().text()
  if (raw.length > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413)
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(raw)
    rc.method = methodOf(parsedBody)
  } catch {
    // Not JSON: the transport answers with a JSON-RPC parse error.
  }

  // Public mode has no identity and no roles: the index holds only role-free
  // pages, and an Authorization header, if any, is ignored.
  let identity: McpIdentity = { user: "", roles: [] }
  if (settings.mode === "private") {
    try {
      identity = await authenticate(request, inject.keys && inject.issuer ? { issuer: inject.issuer, keys: inject.keys } : undefined)
    } catch (err) {
      if (err instanceof McpAuthError) {
        emit(authFailedRecord(rc, err.reason, err.status))
        return authErrorResponse(err)
      }
      emit(failureRecord(rc, err))
      return json({ error: "internal", request_id: rc.requestId }, 500)
    }
    rc.user = identity.user
    rc.roles = identity.roles
  }

  const log: RequestLog = {}
  try {
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
    const server = createMcpServer({
      settings,
      roles: identity.roles,
      baseUrl: siteUrl(),
      requestId: rc.requestId,
      log,
      request: rc,
      callContext: {
        mode: settings.mode,
        ip: clientIp(request, settings.clientIp),
        user: settings.mode === "private" ? identity.user : null,
        roles: identity.roles,
        requestId: rc.requestId,
        request,
      },
      getIndex: inject.getIndex,
    })
    await server.connect(transport)
    const response = await transport.handleRequest(request, parsedBody === undefined ? undefined : { parsedBody })
    emit(requestRecord(rc, log, settings.logQueries))
    return response
  } catch (err) {
    emit(failureRecord(rc, err))
    return json({ error: "internal", request_id: rc.requestId }, 500)
  }
}

export function methodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: "POST" } })
}

// RFC 9728 protected-resource metadata: tells a client which authorization server
// to sign in with. Private mode only; public mode has nothing to sign in to.
export function protectedResourceMetadata(): Response {
  const settings = mcpSettings()
  if (!mcpEnabled() || settings.mode !== "private") return new Response(null, { status: 404 })
  const issuer = getConfig().auth.oidc.issuer.replace(/\/+$/, "")
  return Response.json(
    {
      resource: resourceUrl(settings),
      authorization_servers: [issuer],
      bearer_methods_supported: ["header"],
      // Only `openid`: a client that asks for a scope the provider doesn't define
      // is rejected with invalid_scope.
      scopes_supported: ["openid"],
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  )
}
