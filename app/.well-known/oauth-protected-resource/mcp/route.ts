import { protectedResourceMetadata } from "@/lib/mcp/handler"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(): Promise<Response> {
  return protectedResourceMetadata()
}
