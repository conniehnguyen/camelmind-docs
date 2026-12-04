import { getConfig, isAuthEnabled } from "@/lib/config"
import type { McpBeforeToolCall, McpLogQueries, McpMode } from "@/lib/config-types"

// ai.mcp from camelmind.config.ts with defaults applied and values normalized, so
// the rest of lib/mcp never deals with a missing or oddly typed setting. The
// environment can override enabled and mode, for deployments that ship one image
// to several sites.

export const MCP_PATH = "/mcp"

export type McpSettings = {
  enabled: boolean
  mode: McpMode
  name: string
  maxResults: number
  maxDocChars: number
  logQueries: McpLogQueries
  clientIp?: { header: string; trustedProxies: number }
  beforeToolCall?: McpBeforeToolCall
  audience?: string
  rolesClaim?: string
}

const DEFAULT_MAX_RESULTS = 10
const DEFAULT_MAX_DOC_CHARS = 60000

const positiveInt = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : fallback

function envBool(name: string): boolean | undefined {
  const v = process.env[name]
  if (v === "true") return true
  if (v === "false") return false
  return undefined
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "docs"
}

export function mcpSettings(): McpSettings {
  const config = getConfig()
  const c = config.ai?.mcp
  const requireLogin = config.auth.enabled && config.auth.requireLogin
  const envMode = process.env.CAMELMIND_MCP_MODE
  const mode: McpMode =
    envMode === "public" || envMode === "private" ? envMode : (c?.mode ?? (requireLogin ? "private" : "public"))
  // YAML-style `off` can arrive as false; treat anything unknown as "off".
  const rawLog = c?.logQueries as unknown
  const logQueries: McpLogQueries = rawLog === "all" || rawLog === "zero_results" ? rawLog : "off"
  return {
    enabled: envBool("CAMELMIND_MCP_ENABLED") ?? c?.enabled ?? false,
    mode,
    name: c?.name?.trim() || slugify(config.title),
    maxResults: Math.min(positiveInt(c?.maxResults, DEFAULT_MAX_RESULTS), DEFAULT_MAX_RESULTS),
    maxDocChars: positiveInt(c?.maxDocChars, DEFAULT_MAX_DOC_CHARS),
    logQueries,
    clientIp: c?.clientIp?.header
      ? { header: c.clientIp.header.toLowerCase(), trustedProxies: positiveInt(c.clientIp.trustedProxies, 1) }
      : undefined,
    beforeToolCall: c?.beforeToolCall,
    audience: c?.oidc?.audience?.replace(/\/+$/, ""),
    rolesClaim: c?.oidc?.rolesClaim,
  }
}

// Reasons the configured MCP server can't run safely. The index build throws on
// any of these so a bad configuration can't deploy; at runtime an invalid
// configuration answers 404 as if the server were off.
export function mcpConfigProblems(): string[] {
  const s = mcpSettings()
  if (!s.enabled) return []
  const config = getConfig()
  const problems: string[] = []
  const requireLogin = isAuthEnabled() && config.auth.requireLogin

  if (s.mode === "public" && requireLogin) {
    problems.push(
      'ai.mcp.mode is "public" but the site requires login (auth.requireLogin). ' +
        'A private site cannot have an anonymous MCP server: use mode "private", or turn requireLogin off.',
    )
  }
  if (s.mode === "private") {
    if (!isAuthEnabled()) problems.push('ai.mcp.mode is "private" but auth is not enabled (auth.enabled).')
    if (config.auth.provider !== "oidc") problems.push('ai.mcp.mode is "private" but auth.provider is not "oidc"; MCP sign-in uses the site\'s OIDC provider.')
    if (!config.auth.oidc.issuer) problems.push('ai.mcp.mode is "private" but auth.oidc.issuer is empty.')
  }
  return problems
}

export function resourceUrl(settings: McpSettings): string {
  return settings.audience || `${siteUrl()}${MCP_PATH}`
}

export function siteUrl(): string {
  return getConfig().url.replace(/\/+$/, "")
}

export function resourceMetadataUrl(): string {
  return `${siteUrl()}/.well-known/oauth-protected-resource${MCP_PATH}`
}
