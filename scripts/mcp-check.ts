/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * End-to-end check of the MCP server: leaks, sign-in and the rate-limit hook.
 *
 * Part 1 (fixture): a small made-up site with a public page, a role-gated page,
 *   a hidden page and a page that opted out, served through the real request
 *   handler in both modes. Gated, hidden and opted-out text must never appear in
 *   a public index or in any response, and unknown, hidden, opted-out and
 *   forbidden pages must answer with identical bytes.
 * Part 2 (this site): builds the real index in both modes and probes every nav
 *   location that is gated, hidden or opted out.
 *
 * Needs no network, identity provider or running server. Exits 1 on any failure,
 * so it can gate CI:  npm run mcp:check
 */

// Settings are read from the environment on every call, and auth config when
// lib/config first loads, so set them before importing anything from lib/.
process.env.CAMELMIND_MCP_ENABLED = "true"
process.env.CAMELMIND_AUTH_ENABLED = "true"
process.env.CAMELMIND_AUTH_PROVIDER = "oidc"
process.env.CAMELMIND_AUTH_REQUIRE_LOGIN = "false"
process.env.OIDC_ISSUER = "https://idp.example.test/realms/docs"
process.env.OIDC_CLIENT_ID = "docs"
process.env.CAMELMIND_URL = "https://docs.example.test"
process.env.SESSION_SECRET = "mcp-check-secret-mcp-check-secret"

import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose"

// The server logs one JSON line per request to stdout; keep it out of the report.
const realLog = console.log
console.log = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith('{"ts"')) return
  realLog(...args)
}

const failures: string[] = []
let passed = 0
function check(name: string, ok: boolean, detail?: string) {
  if (ok) passed++
  else {
    failures.push(name)
    console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`)
  }
}

type Rpc = { status: number; headers: Headers; text: string; json: any }

async function main() {
  const { getConfig } = await import("../lib/config")
  const { handleMcpPost, protectedResourceMetadata } = await import("../lib/mcp/handler")
  const { buildDocsIndex } = await import("../lib/docs-index/build")
  const { buildSiteIndex } = await import("../lib/docs-index/site")
  const { findAccessibleDoc } = await import("../lib/docs-index/retrieve")
  const { walkNavLocations } = await import("../lib/docs-index/nav-walk")
  const { getNavForVersion, loadVersions } = await import("../lib/versions")
  const { loadFrontmatterOnly } = await import("../lib/mdx")
  const { clientIp, ipRateKey } = await import("../lib/mcp/client-ip")
  const { resourceUrl, mcpSettings } = await import("../lib/mcp/config")
  type NavConfig = import("../lib/nav-types").NavConfig
  type DocsIndex = import("../lib/docs-index/types").DocsIndex

  const config = getConfig()
  config.ai = { ...config.ai, mcp: { enabled: true } }
  const mcp = config.ai.mcp!
  const setMode = (m: "public" | "private") => { process.env.CAMELMIND_MCP_MODE = m }

  // ---- fixture site ------------------------------------------------------
  const SECRET_GATED = "GATEDZEBRA"
  const SECRET_HIDDEN = "HIDDENOTTER"
  const SECRET_OPTOUT = "OPTOUTLYNX"
  const PUBLIC_WORD = "PUBLICHERON"
  const sources: Record<string, { mcp?: boolean; body: string }> = {
    "content/pub.mdx": { body: `# Public page\n\nIntro ${PUBLIC_WORD}.\n\n## Install\n\nRun the installer ${PUBLIC_WORD}.\n` },
    "content/gated.mdx": { body: `# Gated page\n\nSecret ${SECRET_GATED}.\n\n## Details\n\nMore ${SECRET_GATED}.\n` },
    "content/hidden.mdx": { body: `# Hidden page\n\nSecret ${SECRET_HIDDEN}.\n` },
    "content/optout.mdx": { mcp: false, body: `# Opted out\n\nSecret ${SECRET_OPTOUT}.\n` },
  }
  const fixtureNav: NavConfig = {
    nav: [
      {
        label: "Docs", dropdown: true,
        items: [
          { label: "Public page", slug: "/pub", file: "content/pub.mdx", roles: [] },
          { label: "Gated page", slug: "/gated", file: "content/gated.mdx", roles: ["customer"] },
          { label: "Hidden page", slug: "/hidden", file: "content/hidden.mdx", roles: [], hidden_from_nav: true },
          { label: "Opted out", slug: "/optout", file: "content/optout.mdx", roles: [] },
        ],
      },
    ],
  } as NavConfig
  const buildFixture = (mode: "public" | "private"): DocsIndex =>
    buildDocsIndex({
      mode,
      versions: [{ id: "latest", label: "Latest", stable: true }],
      navFor: () => fixtureNav,
      loadFile: (file) => ({ title: undefined, mcp: sources[file].mcp, resolvedSource: sources[file].body }),
      toLlmText: (s) => s,
    })
  const publicIndex = buildFixture("public")
  const privateIndex = buildFixture("private")

  // ---- helpers -----------------------------------------------------------
  const { publicKey, privateKey } = await generateKeyPair("RS256")
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }
  const keys = createLocalJWKSet({ keys: [jwk] })
  const issuer = process.env.OIDC_ISSUER!
  const audience = () => resourceUrl(mcpSettings())

  async function token(claims: Record<string, unknown> = {}, o: { aud?: string; iss?: string; typ?: string; exp?: string } = {}) {
    return new SignJWT({ typ: o.typ ?? "Bearer", realm_access: { roles: [] }, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(o.iss ?? issuer)
      .setAudience(o.aud ?? audience())
      .setSubject("user-1")
      .setIssuedAt()
      .setExpirationTime(o.exp ?? "5m")
      .sign(privateKey)
  }

  let id = 0
  async function rpc(index: DocsIndex, method: string, params: unknown, headers: Record<string, string> = {}): Promise<Rpc> {
    const res = await handleMcpPost(
      new Request("https://docs.example.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      }),
      { issuer, keys, getIndex: () => index },
    )
    const text = await res.text()
    let json: any
    try { json = JSON.parse(text) } catch { json = undefined }
    return { status: res.status, headers: res.headers, text, json }
  }
  const call = (index: DocsIndex, name: string, args: unknown, headers?: Record<string, string>) =>
    rpc(index, "tools/call", { name, arguments: args }, headers)
  const toolText = (r: Rpc): string => r.json?.result?.content?.[0]?.text ?? ""
  const isError = (r: Rpc): boolean => r.json?.result?.isError === true
  const errCode = (r: Rpc): string | undefined => r.json?.result?._meta?.["io.camelmind.docs/error"]?.code
  const leaks = (text: string) => [SECRET_GATED, SECRET_HIDDEN, SECRET_OPTOUT].filter((s) => text.includes(s))

  // ---- part 1: public mode ------------------------------------------------
  console.log("Public mode")
  setMode("public")
  const publicBlob = JSON.stringify(publicIndex)
  check("public index file holds no gated, hidden or opted-out text", leaks(publicBlob).length === 0, leaks(publicBlob).join(", "))
  check("public index keeps the public page", publicBlob.includes(PUBLIC_WORD))

  const init = await rpc(publicIndex, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "0" } })
  check("initialize works without a token", init.status === 200 && !!init.json?.result?.serverInfo)
  const list = await rpc(publicIndex, "tools/list", {})
  const names: string[] = (list.json?.result?.tools ?? []).map((t: { name: string }) => t.name).sort()
  check("tools are search and fetch", names.join(",") === "fetch,search", names.join(","))

  const sPub = await call(publicIndex, "search", { query: PUBLIC_WORD })
  const sPubBody = JSON.parse(toolText(sPub) || "{}")
  check("search finds the public page", sPubBody.results?.length > 0 && sPubBody.results.every((r: { url: string }) => r.url.startsWith("https://docs.example.test/")))
  const hit = sPubBody.results?.[0]
  const fPub = await call(publicIndex, "fetch", { id: hit?.id ?? "" })
  const fPubBody = JSON.parse(toolText(fPub) || "{}")
  check("fetch returns id, title, text, url, metadata", !!fPubBody.id && !!fPubBody.title && !!fPubBody.text && !!fPubBody.url && !!fPubBody.metadata)
  const byUrl = await call(publicIndex, "fetch", { id: "https://docs.example.test/pub" })
  check("fetch accepts a page URL", JSON.parse(toolText(byUrl) || "{}").title === "Public page")
  const bySection = await call(publicIndex, "fetch", { id: "latest:pub#install" })
  check("fetch reads one section by id#section", JSON.parse(toolText(bySection) || "{}").text?.includes("Run the installer") === true)

  for (const word of [SECRET_GATED, SECRET_HIDDEN, SECRET_OPTOUT]) {
    const r = await call(publicIndex, "search", { query: word })
    check(`search never returns ${word}`, leaks(r.text).length === 0 && JSON.parse(toolText(r)).results.length === 0)
  }
  const unknown = await call(publicIndex, "fetch", { id: "latest:does-not-exist" })
  const probes = ["latest:gated", "latest:hidden", "latest:optout", "/gated", "/hidden", "/optout", "https://docs.example.test/gated"]
  for (const p of probes) {
    const r = await call(publicIndex, "fetch", { id: p })
    check(`fetch ${p} is NOT_FOUND_OR_UNAVAILABLE`, errCode(r) === "NOT_FOUND_OR_UNAVAILABLE" && leaks(r.text).length === 0)
    check(`fetch ${p} answers like an unknown page`, JSON.stringify(r.json?.result) === JSON.stringify(unknown.json?.result))
  }
  const withAuth = await call(publicIndex, "fetch", { id: "latest:gated" }, { authorization: `Bearer ${await token({ realm_access: { roles: ["customer"] } })}` })
  check("a token does not unlock anything in public mode", errCode(withAuth) === "NOT_FOUND_OR_UNAVAILABLE")
  check("protected-resource metadata is 404 in public mode", protectedResourceMetadata().status === 404)
  const getRes = await (await import("../app/mcp/route")).GET()
  check("GET /mcp is 405", getRes.status === 405)

  // ---- part 1: private mode ----------------------------------------------
  console.log("Private mode")
  setMode("private")
  const noToken = await call(privateIndex, "search", { query: PUBLIC_WORD })
  check("no token is 401 with a resource_metadata challenge", noToken.status === 401 && /resource_metadata="https:\/\/docs\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/.test(noToken.headers.get("www-authenticate") ?? ""))
  const bad = [
    ["garbage token", "not-a-jwt"],
    ["wrong audience", await token({}, { aud: "https://other.example/mcp" })],
    ["wrong issuer", await token({}, { iss: "https://evil.example/realms/x" })],
    ["expired token", await token({}, { exp: "-1m" })],
    ["ID token (typ ID)", await token({}, { typ: "ID" })],
  ] as const
  for (const [label, t] of bad) {
    const r = await call(privateIndex, "search", { query: PUBLIC_WORD }, { authorization: `Bearer ${t}` })
    check(`${label} is 401`, r.status === 401 && r.headers.get("www-authenticate")?.includes("invalid_token") === true, `status ${r.status}`)
  }
  const meta = protectedResourceMetadata()
  const metaBody = await meta.json()
  check("protected-resource metadata names the issuer and resource", meta.status === 200 && metaBody.authorization_servers?.[0] === issuer && metaBody.resource === audience())

  const plain = { authorization: `Bearer ${await token()}` }
  const customer = { authorization: `Bearer ${await token({ realm_access: { roles: ["customer"] } })}` }
  const unknownP = await call(privateIndex, "fetch", { id: "latest:does-not-exist" }, plain)
  const gatedPlain = await call(privateIndex, "fetch", { id: "latest:gated" }, plain)
  check("a user without the role gets NOT_FOUND for a gated page", errCode(gatedPlain) === "NOT_FOUND_OR_UNAVAILABLE" && JSON.stringify(gatedPlain.json?.result) === JSON.stringify(unknownP.json?.result))
  const searchPlain = await call(privateIndex, "search", { query: SECRET_GATED }, plain)
  check("a user without the role cannot search gated text", JSON.parse(toolText(searchPlain)).results.length === 0)
  const gatedCustomer = await call(privateIndex, "fetch", { id: "latest:gated" }, customer)
  check("a user with the role can fetch the gated page", JSON.parse(toolText(gatedCustomer) || "{}").text?.includes(SECRET_GATED) === true)
  const searchCustomer = await call(privateIndex, "search", { query: SECRET_GATED }, customer)
  check("a user with the role can search it", JSON.parse(toolText(searchCustomer)).results.length > 0)
  for (const p of ["latest:hidden", "latest:optout", "/hidden", "/optout"]) {
    const r = await call(privateIndex, "fetch", { id: p }, customer)
    check(`hidden and opted-out pages stay unreachable in private mode (${p})`, errCode(r) === "NOT_FOUND_OR_UNAVAILABLE" && leaks(r.text).length === 0)
  }
  check("hidden and opted-out text is not in the private index either", leaks(JSON.stringify(privateIndex)).filter((s) => s !== SECRET_GATED).length === 0)

  // ---- part 1: rate-limit hook -------------------------------------------
  console.log("beforeToolCall hook")
  setMode("public")
  const seen: Array<{ tool: string; ip: string | null; user: string | null; mode: string }> = []
  let allowed = 2
  mcp.clientIp = { header: "x-forwarded-for", trustedProxies: 1 }
  mcp.beforeToolCall = (ctx) => {
    seen.push({ tool: ctx.tool, ip: ctx.ip, user: ctx.user, mode: ctx.mode })
    if (allowed-- <= 0) return { allow: false, message: "Limit reached. Sign in for more.", retryAfterSeconds: 60 }
  }
  await rpc(publicIndex, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "0" } })
  await rpc(publicIndex, "tools/list", {})
  check("initialize and tools/list never reach the hook", seen.length === 0)
  const xff = { "x-forwarded-for": "6.6.6.6, 203.0.113.9" }
  const c1 = await call(publicIndex, "search", { query: PUBLIC_WORD }, xff)
  const c2 = await call(publicIndex, "fetch", { id: "latest:pub" }, xff)
  const c3 = await call(publicIndex, "search", { query: PUBLIC_WORD }, xff)
  check("the first calls in the allowance go through", !isError(c1) && !isError(c2))
  check("the next call is denied with RATE_LIMITED and the site's message", isError(c3) && errCode(c3) === "RATE_LIMITED" && toolText(c3).includes("Sign in for more") && c3.json.result._meta["io.camelmind.docs/error"].retry_after_seconds === 60)
  check("the hook sees the tool name and mode", seen.map((s) => s.tool).join(",") === "search,fetch,search" && seen.every((s) => s.mode === "public"))
  check("the hook's ip is the entry the trusted proxy appended, not the spoofable leftmost one", seen.every((s) => s.ip === "203.0.113.9"), JSON.stringify(seen.map((s) => s.ip)))
  check("public mode passes no user", seen.every((s) => s.user === null))

  mcp.beforeToolCall = () => { throw new Error("redis down") }
  const open = await call(publicIndex, "search", { query: PUBLIC_WORD })
  check("a hook that throws lets the call through (fail open)", !isError(open))

  setMode("private")
  const seenPrivate: Array<{ user: string | null; roles: string[] }> = []
  mcp.beforeToolCall = (ctx) => { seenPrivate.push({ user: ctx.user, roles: ctx.roles }) }
  await call(privateIndex, "search", { query: PUBLIC_WORD }, customer)
  await call(privateIndex, "search", { query: PUBLIC_WORD }, customer)
  check("private mode passes a stable hashed user and the roles", seenPrivate.length === 2 && !!seenPrivate[0].user && seenPrivate[0].user === seenPrivate[1].user && !seenPrivate[0].user!.includes("user-1") && seenPrivate[0].roles.includes("customer"))
  mcp.beforeToolCall = undefined
  mcp.clientIp = undefined

  const req = (h: Record<string, string>) => new Request("https://x.test/mcp", { headers: h })
  check("clientIp is null unless a header is configured", clientIp(req({ "x-forwarded-for": "1.1.1.1" }), undefined) === null)
  check("clientIp reads cf-connecting-ip as written", clientIp(req({ "cf-connecting-ip": "198.51.100.7" }), { header: "cf-connecting-ip", trustedProxies: 1 }) === "198.51.100.7")
  check("clientIp strips a port", clientIp(req({ "x-real-ip": "198.51.100.7:4433" }), { header: "x-real-ip", trustedProxies: 1 }) === "198.51.100.7")
  check("clientIp with two trusted proxies", clientIp(req({ "x-forwarded-for": "9.9.9.9, 203.0.113.9, 10.0.0.2" }), { header: "x-forwarded-for", trustedProxies: 2 }) === "203.0.113.9")
  check("ipRateKey keeps IPv4 whole", ipRateKey("198.51.100.7") === "198.51.100.7")
  check("ipRateKey groups IPv6 by /64", ipRateKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd") === ipRateKey("2001:DB8:1:2::1") && ipRateKey("2001:db8:1:3::1") !== ipRateKey("2001:db8:1:2::1"))
  check("ipRateKey unwraps IPv4-mapped IPv6", ipRateKey("::ffff:198.51.100.7") === "198.51.100.7")

  // ---- part 2: this site's real content ----------------------------------
  console.log("This site's content")
  const siteIndexPublic = buildSiteIndex("public")
  const siteIndexPrivate = buildSiteIndex("private")
  const { versions } = loadVersions()
  let probed = 0
  for (const v of versions) {
    for (const loc of walkNavLocations(getNavForVersion(v.id), v.id)) {
      const optedOut = (() => { try { return loadFrontmatterOnly(loc.file).mcp === false } catch { return false } })()
      const publicWithoutRoles = !loc.hidden && loc.roles.length === 0 && !optedOut
      const inPublic = !!findAccessibleDoc(siteIndexPublic, [], { url: loc.slug }, config.url)
      const inPrivateAnon = !!findAccessibleDoc(siteIndexPrivate, [], { url: loc.slug }, config.url)
      probed++
      if (publicWithoutRoles) continue
      // Gated, hidden or opted-out: not reachable by an anonymous caller in either mode.
      check(`${v.id} ${loc.slug} (${loc.hidden ? "hidden" : optedOut ? "opted out" : "gated"}) is not reachable anonymously`, !inPublic && !inPrivateAnon)
    }
  }
  const publicSiteBlob = JSON.stringify(siteIndexPublic)
  // A file is reachable anonymously when some version lists it at a visible, role-free slug.
  const anonymousFiles = new Set<string>()
  const navFiles = new Set<string>()
  for (const v of versions) {
    for (const l of walkNavLocations(getNavForVersion(v.id), v.id)) {
      navFiles.add(l.file)
      if (l.roles.length === 0 && !l.hidden) anonymousFiles.add(l.file)
    }
  }
  const stray = siteIndexPublic.docs.filter((d) => !anonymousFiles.has(d.file)).map((d) => d.file)
  check("every file in the public site index has a role-free, visible nav location", stray.length === 0, stray.join(", "))
  check(`site has ${navFiles.size - anonymousFiles.size} nav-only-gated or hidden files, none in the public index`, true)
  check("public site index carries no role names", !/"roles":\["[^"]/.test(publicSiteBlob))
  check(`probed ${probed} nav locations`, probed > 0)

  console.log(`\n${passed} passed, ${failures.length} failed`)
  if (failures.length) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
