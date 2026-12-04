import siteConfig from "@/camelmind.config"
import type { AuthConfig, CamelMindConfig, NotificationDestination } from "./config-types"

export type { AuthConfig, AuthProvider, CamelMindConfig, AiConfig, LlmsTxtConfig, OidcConfig, NotificationDestination, McpConfig, McpMode, McpLogQueries, McpTool, McpToolCallContext, McpToolCallDecision, McpBeforeToolCall } from "./config-types"

let _config: CamelMindConfig | null = null

export function getConfig(): CamelMindConfig {
  if (!_config) _config = siteConfig
  return _config
}

export function isAuthEnabled(): boolean {
  if (process.env.OFFLINE_MODE === "true") return false
  return getConfig().auth.enabled
}

export function isPrivateSite(): boolean {
  return isAuthEnabled() && getConfig().auth.requireLogin
}

export function getAuthConfig(): AuthConfig {
  return getConfig().auth
}

export function isPublicPath(pathname: string): boolean {
  const { publicPaths } = getAuthConfig()
  return publicPaths.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

export function showLastUpdated(): boolean {
  return getConfig().site?.showLastUpdated !== false
}

export function showLastUpdateAuthor(): boolean {
  return getConfig().site?.showLastUpdateAuthor === true
}

export function showFeedbackWidget(): boolean {
  return getConfig().site?.showFeedbackWidget === true
}

export function showDocComments(): boolean {
  return getConfig().site?.showDocComments === true
}

export function notificationDestinations(): NotificationDestination[] {
  return getConfig().notifications?.destinations ?? ["slack"]
}
