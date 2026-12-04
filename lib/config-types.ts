export type AuthProvider = "dev-mock" | "oidc"

export type OidcConfig = {
  issuer: string
  clientId: string
  clientSecret: string
  rolesClaim: string
  roleMapping: Record<string, string>
}

export type AuthConfig = {
  enabled: boolean
  requireLogin: boolean
  provider: AuthProvider
  oidc: OidcConfig
  publicPaths: string[]
}

export type SiteFeatures = {
  showLastUpdated?: boolean
  showLastUpdateAuthor?: boolean
  showFeedbackWidget?: boolean
  // Lets readers highlight text and leave an inline comment, separate from
  // the thumbs up/down feedback widget above.
  showDocComments?: boolean
}

// Where feedback-widget ratings and doc comments get delivered. Both features
// share this one routing config so a site only configures destinations once.
export type NotificationDestination = "slack" | "email"

export type NotificationsConfig = {
  // Defaults to ["slack"] when omitted, matching the feedback widget's
  // original Slack-only behavior.
  destinations?: NotificationDestination[]
}

export type ApiSpecEntry = {
  label: string
  file: string
}

export type ApiReferenceConfig = {
  enabled: boolean
  specs: Record<string, ApiSpecEntry>
  navLabel?: string
  languages?: string[]
  roles?: string[]
}

export type LlmsTxtConfig = {
  enabled?: boolean
  directive?: string
}

export type AiViewConfig = {
  enabled?: boolean
  roles?: string[]
}

export type ContentSignalConfig = {
  search?: "yes" | "no"
  aiInput?: "yes" | "no"
  aiTrain?: "yes" | "no"
}

export type RobotsConfig = {
  enabled?: boolean
  contentSignal?: ContentSignalConfig
}

export type SitemapConfig = {
  enabled?: boolean
  includeVersions?: "stable" | "all"
}

export type RagCheckEvaluator = "heuristic" | "ragas" | "trulens"

export type RagCheckConfig = {
  enabled?: boolean
  localOnly?: boolean
  roles?: string[]
  allowUserApiKeys?: boolean
  defaultEvaluator?: RagCheckEvaluator
  allowedEvaluators?: RagCheckEvaluator[]
  defaultChunkSize?: number
  defaultChunkOverlap?: number
  maxGeneratedQuestions?: number
}

export type McpMode = "public" | "private"
export type McpLogQueries = "off" | "zero_results" | "all"
export type McpTool = "search" | "fetch"

// Handed to ai.mcp.beforeToolCall before every search or fetch call. It is the
// one extension point for rate limiting and metering: CamelMind ships no limiter.
export type McpToolCallContext = {
  tool: McpTool
  mode: McpMode
  // Client address, read from ai.mcp.clientIp. null when that isn't configured
  // or the header is absent.
  ip: string | null
  // Private mode: an HMAC of the token's `sub` (stable per user, not reversible).
  // Public mode: null.
  user: string | null
  roles: string[]
  requestId: string
  // The incoming HTTP request. Read headers only; its body is already consumed.
  request: Request
}

export type McpToolCallDecision =
  | void
  | undefined
  | { allow: true }
  | { allow: false; message?: string; retryAfterSeconds?: number }

export type McpBeforeToolCall = (ctx: McpToolCallContext) => McpToolCallDecision | Promise<McpToolCallDecision>

export type McpConfig = {
  enabled?: boolean
  // "public": anonymous, public pages only. "private": OAuth sign-in required,
  // pages filtered by the user's roles. Defaults to "private" when the site
  // requires login, otherwise "public".
  mode?: McpMode
  // Server name shown in MCP clients. Defaults to a slug of the site title.
  name?: string
  maxResults?: number
  maxDocChars?: number
  logQueries?: McpLogQueries
  // Where to read the caller's IP from, for beforeToolCall. Only set this to a
  // header your own proxy or CDN writes; anything else lets callers spoof it.
  clientIp?: {
    header: string          // e.g. "x-forwarded-for", "cf-connecting-ip", "x-real-ip"
    trustedProxies?: number // x-forwarded-for only: proxies in front of the app (default 1)
  }
  beforeToolCall?: McpBeforeToolCall
  // Private mode only. Defaults come from auth.oidc.
  oidc?: {
    audience?: string       // default: <site url>/mcp
    rolesClaim?: string     // read from the ACCESS token; default: auth.oidc.rolesClaim
  }
}

export type AiConfig = {
  mcp?: McpConfig
  llmsTxt?: LlmsTxtConfig
  robotsTxt?: RobotsConfig
  sitemap?: SitemapConfig
  aiView?: AiViewConfig
  ragCheck?: RagCheckConfig
}

export type RepoConfig = {
  // Branch to read commit history from when looking up "last updated" info
  // via the GitHub/GitLab API. Defaults to "main".
  branch?: string
}

export type CamelMindConfig = {
  title: string
  tagline: string
  url: string
  contentDir: string
  navFile: string
  versionsFile: string
  auth: AuthConfig
  links: {
    // Also used to derive the GitHub/GitLab API repo (owner/name/provider)
    // for "last updated" lookups — see lib/git-history.ts.
    github?: string
  }
  repo?: RepoConfig
  site?: SiteFeatures
  notifications?: NotificationsConfig
  apiReference?: ApiReferenceConfig
  ai?: AiConfig
}
