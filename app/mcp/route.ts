import { handleMcpPost, methodNotAllowed } from "@/lib/mcp/handler"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request): Promise<Response> {
  return handleMcpPost(request)
}

// Stateless server: no server-initiated stream (GET) and no session to end (DELETE).
export const GET = methodNotAllowed
export const DELETE = methodNotAllowed
