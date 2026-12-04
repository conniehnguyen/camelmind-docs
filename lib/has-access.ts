// Role check shared by the website and the MCP server. Kept out of lib/auth.ts so
// code that only needs the rule (the docs index, check scripts) doesn't pull in
// next/headers.
export function hasAccess(requiredRoles: string[], userRoles: string[]): boolean {
  if (requiredRoles.length === 0) return true
  return requiredRoles.some((r) => userRoles.includes(r))
}
