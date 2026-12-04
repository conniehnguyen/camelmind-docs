import type { NavConfig, NavEntry, NavChild, NavGroup } from "@/lib/nav-types"

// One place a page is reachable in a version's nav. Unlike lib/kb-export's
// collectNavPages this tracks `hidden`: an entry flagged hidden_from_nav is
// served by URL on the website but kept out of the MCP index, together with
// everything nested under it.
export type NavLocation = {
  version: string
  slug: string
  file: string
  label: string
  roles: string[]
  breadcrumb: string[]   // group > section > ... labels above the page, top-down
  hidden: boolean
}

export function walkNavLocations(nav: NavConfig, version: string): NavLocation[] {
  const out: NavLocation[] = []

  const visit = (node: NavEntry | NavChild, trail: string[], hidden: boolean) => {
    const isHidden = hidden || Boolean((node as NavEntry).hidden_from_nav)
    if (node.file) {
      out.push({
        version,
        slug: node.slug,
        file: node.file,
        label: node.label,
        roles: node.roles ?? [],
        breadcrumb: trail,
        hidden: isHidden,
      })
    }
    const kids = [...((node as NavEntry).section ?? []), ...(node.children ?? [])]
    for (const child of kids) visit(child, [...trail, node.label], isHidden)
  }

  for (const item of nav.nav) {
    if ("dropdown" in item) {
      for (const entry of (item as NavGroup).items ?? []) visit(entry, [(item as NavGroup).label], false)
    } else {
      visit(item as NavEntry, [], false)
    }
  }
  return out
}
