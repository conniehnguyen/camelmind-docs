import { createHmac, randomBytes } from "crypto"
import { createRemoteJWKSet, jwtVerify, errors, type JWTVerifyGetKey, type JWTPayload } from "jose"
import { getConfig } from "@/lib/config"
import { extractRoles } from "@/lib/auth-roles"
import { mcpSettings, resourceMetadataUrl, resourceUrl } from "./config"

// Bearer-token authentication for private mode. The server only validates access
// tokens issued by the site's own OIDC provider (auth.oidc.issuer); it never sees
// a password, a cookie or a client secret. Fails closed: if keys can't be fetched
// the answer is 503, never anonymous access.

const ALLOWED_ALGORITHMS = ["RS256", "RS384", "RS512", "ES256", "ES384", "PS256"]
const CLOCK_TOLERANCE_SECONDS = 30
const FETCH_TIMEOUT_MS = 3000

export type McpIdentity = {
  user: string       // HMAC of `sub`: countable per user, not reversible to a person
  roles: string[]
}

export type AuthFailureReason =
  | "missing"
  | "invalid"
  | "expired"
  | "bad_signature"
  | "bad_issuer"
  | "bad_audience"
  | "jwks_unavailable"

export class McpAuthError extends Error {
  constructor(public reason: AuthFailureReason) {
    super(`mcp auth failed: ${reason}`)
    this.name = "McpAuthError"
  }
  get status(): 401 | 503 {
    return this.reason === "jwks_unavailable" ? 503 : 401
  }
}

type Discovery = { issuer: string; jwks_uri: string }

let discovery: { value: Discovery; keys: JWTVerifyGetKey; at: number } | null = null
const DISCOVERY_TTL_MS = 10 * 60 * 1000

// OIDC discovery gives the issuer value tokens must carry and the key set URL, so
// this works with any provider and not only Keycloak. Cached; jose refreshes the
// key set itself when it sees an unknown `kid`.
async function providerKeys(issuerUrl: string): Promise<{ issuer: string; keys: JWTVerifyGetKey }> {
  if (discovery && Date.now() - discovery.at < DISCOVERY_TTL_MS) {
    return { issuer: discovery.value.issuer, keys: discovery.keys }
  }
  let res: Response
  try {
    res = await fetch(`${issuerUrl.replace(/\/+$/, "")}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch {
    throw new McpAuthError("jwks_unavailable")
  }
  if (!res.ok) throw new McpAuthError("jwks_unavailable")
  const value = (await res.json().catch(() => null)) as Discovery | null
  if (!value?.issuer || !value.jwks_uri) throw new McpAuthError("jwks_unavailable")
  const keys = createRemoteJWKSet(new URL(value.jwks_uri), { timeoutDuration: FETCH_TIMEOUT_MS })
  discovery = { value, keys, at: Date.now() }
  return { issuer: value.issuer, keys }
}

let hmacKey: Buffer | null = null
function userHashKey(): Buffer {
  if (hmacKey) return hmacKey
  const secret = process.env.SESSION_SECRET
  // Without a configured secret, hashes are still stable within this process.
  hmacKey = secret ? Buffer.from(secret) : randomBytes(32)
  return hmacKey
}

export function hashSub(sub: string): string {
  return createHmac("sha256", userHashKey()).update(sub).digest("hex").slice(0, 32)
}

function classify(err: unknown): AuthFailureReason {
  if (err instanceof errors.JWTExpired) return "expired"
  if (err instanceof errors.JWTClaimValidationFailed) {
    if (err.claim === "iss") return "bad_issuer"
    if (err.claim === "aud") return "bad_audience"
    if (err.claim === "exp" || err.claim === "nbf") return "expired"
    return "invalid"
  }
  if (err instanceof errors.JWKSTimeout) return "jwks_unavailable"
  if (err instanceof errors.JWKSNoMatchingKey || err instanceof errors.JWSSignatureVerificationFailed) {
    return "bad_signature"
  }
  if (err instanceof errors.JOSEAlgNotAllowed || err instanceof errors.JWSInvalid || err instanceof errors.JWTInvalid) {
    return "invalid"
  }
  // The key fetch itself failing (network error, non-200, unparseable key set).
  // Anything we can't place is a dependency failure, not a verdict on the token.
  return "jwks_unavailable"
}

export type VerifyOptions = {
  issuer: string
  audience: string
  keys: JWTVerifyGetKey
  rolesClaim: string
  roleMapping: Record<string, string>
}

export async function verifyAccessToken(token: string, opts: VerifyOptions): Promise<McpIdentity> {
  let payload: JWTPayload
  try {
    ;({ payload } = await jwtVerify(token, opts.keys, {
      issuer: opts.issuer,
      audience: opts.audience,
      algorithms: ALLOWED_ALGORITHMS,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    }))
  } catch (err) {
    throw new McpAuthError(classify(err))
  }
  if (typeof payload.sub !== "string") throw new McpAuthError("invalid")
  // Keycloak marks ID and refresh tokens `typ: ID` / `Refresh`. Where a provider
  // sets `typ`, only an access token (Bearer, or at+jwt in the header) is accepted.
  if (typeof payload.typ === "string" && payload.typ !== "Bearer") throw new McpAuthError("invalid")
  return {
    user: hashSub(payload.sub),
    roles: extractRoles(payload as Record<string, unknown>, { rolesClaim: opts.rolesClaim, roleMapping: opts.roleMapping }),
  }
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization")
  const m = header?.match(/^Bearer\s+(\S+)$/i)
  return m ? m[1] : null
}

// `keys` and `issuer` let tests supply a local key set instead of the provider's.
export async function authenticate(
  request: Request,
  inject?: { issuer: string; keys: JWTVerifyGetKey },
): Promise<McpIdentity> {
  const token = bearerToken(request)
  if (!token) throw new McpAuthError("missing")
  const { oidc } = getConfig().auth
  const settings = mcpSettings()
  // No issuer configured: nothing to validate against, so nothing can be served.
  if (!oidc.issuer) throw new McpAuthError("jwks_unavailable")
  const { issuer, keys } = inject ?? (await providerKeys(oidc.issuer))
  return verifyAccessToken(token, {
    issuer,
    audience: resourceUrl(settings),
    keys,
    rolesClaim: settings.rolesClaim ?? oidc.rolesClaim,
    roleMapping: oidc.roleMapping,
  })
}

// 401 carries WWW-Authenticate pointing at the protected-resource metadata so a
// client can start sign-in.
export function authErrorResponse(err: McpAuthError): Response {
  if (err.status === 503) {
    return Response.json(
      { error: "temporarily_unavailable" },
      { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } },
    )
  }
  const metadata = resourceMetadataUrl()
  const challenge =
    err.reason === "missing"
      ? `Bearer resource_metadata="${metadata}"`
      : `Bearer error="invalid_token", resource_metadata="${metadata}"`
  return Response.json(
    { error: err.reason === "missing" ? "unauthorized" : "invalid_token" },
    { status: 401, headers: { "WWW-Authenticate": challenge, "Cache-Control": "no-store" } },
  )
}
