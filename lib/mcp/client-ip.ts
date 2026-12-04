// Client address for ai.mcp.beforeToolCall. A Next.js route handler can't see the
// TCP peer, so the address comes from a header the site's own proxy or CDN sets.
// Nothing is read unless ai.mcp.clientIp names that header: any other header
// would let a caller pick its own address and dodge a limit.

export type ClientIpConfig = { header: string; trustedProxies: number }

export function clientIp(request: Request, config: ClientIpConfig | undefined): string | null {
  if (!config) return null
  const raw = request.headers.get(config.header)
  if (!raw) return null

  if (config.header === "x-forwarded-for") {
    // Each proxy appends the address it received the request from, so the entry
    // `trustedProxies` from the right is the first one our own infrastructure
    // saw. Entries to its left are whatever the caller sent.
    const parts = raw.split(",").map((p) => p.trim()).filter(Boolean)
    const at = parts.length - config.trustedProxies
    return normalizeIp(at >= 0 ? parts[at] : parts[0])
  }
  return normalizeIp(raw.split(",")[0])
}

function normalizeIp(value: string | undefined): string | null {
  const v = value?.trim()
  if (!v) return null
  // "1.2.3.4:5678" and "[::1]:5678" carry a port.
  const bracketed = v.match(/^\[([^\]]+)\](?::\d+)?$/)
  if (bracketed) return bracketed[1].toLowerCase()
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(v)) return v.slice(0, v.lastIndexOf(":"))
  return v.toLowerCase()
}

// A key to count by. IPv6 users usually hold a whole /64, so counting per address
// would give each of them 2^64 allowances; IPv4 addresses (and IPv4-mapped IPv6)
// are kept whole.
export function ipRateKey(ip: string | null): string | null {
  if (!ip) return null
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i)
  if (mapped) return mapped[1]
  if (!ip.includes(":")) return ip
  const groups = expandIpv6(ip)
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : ip
}

function expandIpv6(ip: string): string[] | null {
  const noZone = ip.split("%")[0]
  const halves = noZone.split("::")
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(":") : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail]
  return all.map((g) => g.replace(/^0+(?=.)/, "").toLowerCase() || "0")
}
