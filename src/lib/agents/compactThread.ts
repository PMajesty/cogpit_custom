import { jsonFetch } from "@/lib/auth"
import { readError } from "@/lib/httpJson"

export async function compactThread(sessionId: string): Promise<void> {
  const response = await jsonFetch(`/api/codex/threads/${encodeURIComponent(sessionId)}/compact`, {})
  if (!response.ok) throw new Error(await readError(response, "Could not compact context"))
}
