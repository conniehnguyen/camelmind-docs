import { hasAccess } from "@/lib/has-access"
import type { IndexedDoc } from "./types"

// The only access check for MCP content. Search, retrieval and anything added
// later go through these two functions, so org or entitlement rules have one
// place to land. A document is readable when at least one of its nav locations
// is readable, the same rule the website applies per slug.

export function canAccess(doc: Pick<IndexedDoc, "locations">, userRoles: string[]): boolean {
  return doc.locations.some((l) => hasAccess(l.roles, userRoles))
}

// First location (nav order) the user can open, as an absolute URL. Never a
// slug the user couldn't open, so a customer isn't sent to a staff-only URL.
export function urlFor(
  doc: Pick<IndexedDoc, "locations">,
  userRoles: string[],
  baseUrl: string,
  sectionId?: string,
): string | null {
  const loc = doc.locations.find((l) => hasAccess(l.roles, userRoles))
  if (!loc) return null
  const base = `${baseUrl.replace(/\/+$/, "")}${loc.slug}`
  return sectionId ? `${base}#${sectionId}` : base
}
