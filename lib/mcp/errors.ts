import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"

// Tool-level errors. Each carries a stable `code` clients and tests can
// match on. Text never includes titles, slugs, snippets or stack traces.

export type ErrorCode = "INVALID_ARGUMENT" | "NOT_FOUND_OR_UNAVAILABLE" | "INDEX_UNAVAILABLE" | "RATE_LIMITED" | "INTERNAL"

// The code travels in the text ("CODE: message") and in _meta, where clients and
// tests can match on it.
export const ERROR_META_KEY = "io.camelmind.docs/error"

function build(code: ErrorCode, message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: `${code}: ${message}` }],
    _meta: { [ERROR_META_KEY]: { code, ...extra } },
  }
}

export function errorOf(result: CallToolResult): { code: ErrorCode; request_id?: string } | undefined {
  return (result._meta as Record<string, { code: ErrorCode; request_id?: string }> | undefined)?.[ERROR_META_KEY]
}

export const invalidArgument = (message: string) => build("INVALID_ARGUMENT", message)

// One fixed response for "no such page", "page excluded from the index" and "page
// you can't read", so the server never confirms that a gated page exists. It has
// no request ID and no echo of the input, which keeps the bytes identical.
export const notFoundOrUnavailable = () =>
  build(
    "NOT_FOUND_OR_UNAVAILABLE",
    "No documentation page matches that identifier, or it is not available to your account. Check the identifier, or ask the site's maintainers if you expect access.",
  )

export const indexUnavailable = () =>
  build("INDEX_UNAVAILABLE", "The documentation index is temporarily unavailable. Try again later.")

// Returned when ai.mcp.beforeToolCall denies a call. The message is the site's own
// text, so it can say how to get more quota.
export const rateLimited = (message?: string, retryAfterSeconds?: number) =>
  build("RATE_LIMITED", message || "Too many requests. Try again later.", {
    ...(retryAfterSeconds ? { retry_after_seconds: retryAfterSeconds } : {}),
  })

export const internalError = (requestId: string) =>
  build("INTERNAL", `Something went wrong on the server. Include request ID ${requestId} if you contact the site's maintainers.`, { request_id: requestId })
